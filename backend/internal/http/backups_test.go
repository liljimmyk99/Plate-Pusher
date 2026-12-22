package http

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/backup"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

func TestBackupRoutesAreAdminOnly(t *testing.T) {
	a := newTestAPIWith(t, func(_ *sql.DB, d *Deps) { d.BackupDir = t.TempDir() })
	for _, c := range [][2]string{{"GET", "/v1/admin/backups"}, {"POST", "/v1/admin/backups"}, {"GET", "/v1/admin/backups/x/events"}} {
		wantError(t, a.call(c[0], c[1], tokMember, ""), 403, api.ErrorErrorCodeAdminRequired)
		wantError(t, a.call(c[0], c[1], "", ""), 401, api.ErrorErrorCodeUnauthenticated)
	}
}

func TestBackupsOff(t *testing.T) {
	a := newTestAPI(t)
	var list api.BackupList
	a.jsonCall("GET", "/v1/admin/backups", tokAdmin, nil, 200, &list)
	if list.Enabled || !list.Folder.IsNull() || !list.Running.IsNull() || !list.NextNightlyAt.IsNull() || len(list.Snapshots) != 0 {
		t.Fatalf("list = %+v", list)
	}
	wantError(t, a.call("POST", "/v1/admin/backups", tokAdmin, ""), 409, "backups_off")
	wantError(t, a.call("GET", "/v1/admin/backups/x/events", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
}

type sseEvent struct {
	name string
	run  api.BackupRun
}

// readEvent reads one Server-Sent Event from r, up to its blank line. It returns
// the event, and false when the stream ended first. Data that isn't a backup run
// fails t.
func readEvent(t *testing.T, r *bufio.Reader) (sseEvent, bool) {
	t.Helper()
	var ev sseEvent
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return ev, false
		}
		line = strings.TrimRight(line, "\n")
		switch {
		case line == "":
			return ev, true
		case strings.HasPrefix(line, "event: "):
			ev.name = strings.TrimPrefix(line, "event: ")
		case strings.HasPrefix(line, "data: "):
			if err := json.Unmarshal([]byte(strings.TrimPrefix(line, "data: ")), &ev.run); err != nil {
				t.Fatal(err)
			}
		}
	}
}

// openEvents opens the event stream of the backup run id on srv as the admin and
// returns a reader over it. The stream is closed when t ends, and an answer that
// isn't an event stream fails t.
func openEvents(t *testing.T, srv *httptest.Server, id string) *bufio.Reader {
	t.Helper()
	req, _ := http.NewRequest("GET", srv.URL+"/v1/admin/backups/"+id+"/events", nil)
	req.Header.Set("Authorization", "Bearer "+tokAdmin)
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatalf("events = %d %q", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	return bufio.NewReader(resp.Body)
}

// Back up now: 202 running, 409 while it runs, then the events stream shows
// snapshot → save → prune and ends with the host path and scp line.
func TestBackUpNowStreamsProgressThenFinished(t *testing.T) {
	dir := t.TempDir()
	// The backup's own database handle has one connection, which the test
	// holds to keep the run in its snapshot step.
	held, err := store.Open(t.TempDir() + "/held.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { held.Close() })
	if err := store.Migrate(context.Background(), held); err != nil {
		t.Fatal(err)
	}
	held.SetMaxOpenConns(1)
	conn, err := held.Conn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	svc := backup.NewService(held, backup.Settings{Dir: dir, HostDir: "/srv/pp/backups", SSHHost: "macmini"}, nil, nil)
	a := newTestAPIWith(t, func(_ *sql.DB, d *Deps) { d.Backups = svc })
	srv := httptest.NewServer(a.h)
	t.Cleanup(srv.Close)

	var run api.BackupRun
	a.jsonCall("POST", "/v1/admin/backups", tokAdmin, nil, 202, &run)
	if run.Status != "running" || run.Kind != "manual" || !strings.HasSuffix(run.FileName, "-manual.db") || !run.HostPath.IsNull() || !run.CopyCommand.IsNull() {
		t.Fatalf("started = %+v", run)
	}
	wantError(t, a.call("POST", "/v1/admin/backups", tokAdmin, ""), 409, "backup_running")
	var list api.BackupList
	a.jsonCall("GET", "/v1/admin/backups", tokAdmin, nil, 200, &list)
	if r, err := list.Running.Get(); err != nil || r.Id != run.Id || !list.Enabled || list.HostFolder.MustGet() != "/srv/pp/backups" {
		t.Fatalf("list while running = %+v", list)
	}

	events := openEvents(t, srv, run.Id)
	first, ok := readEvent(t, events)
	if !ok || first.name != "progress" || first.run.Phase.MustGet() != "snapshot" {
		t.Fatalf("first = %+v", first)
	}
	conn.Close() // let the run go
	phases := []string{"snapshot"}
	var last sseEvent
	for {
		ev, ok := readEvent(t, events)
		if !ok {
			break
		}
		last = ev
		if ev.name == "progress" {
			if p := string(ev.run.Phase.MustGet()); p != phases[len(phases)-1] {
				phases = append(phases, p)
			}
		}
	}
	if strings.Join(phases, ",") != "snapshot,save,prune" {
		t.Fatalf("phases = %v", phases)
	}
	want := "/srv/pp/backups/" + run.FileName
	if last.name != "finished" || last.run.Status != "succeeded" || last.run.HostPath.MustGet() != want ||
		last.run.CopyCommand.MustGet() != "scp macmini:"+want+" ." || last.run.SizeBytes.MustGet() == 0 || !last.run.ErrorMessage.IsNull() {
		t.Fatalf("last = %+v", last)
	}

	// A late subscriber gets finished at once; the list shows the snapshot.
	ev, ok := readEvent(t, openEvents(t, srv, run.Id))
	if !ok || ev.name != "finished" || ev.run.CopyCommand.MustGet() == "" {
		t.Fatalf("late = %+v", ev)
	}
	a.jsonCall("GET", "/v1/admin/backups", tokAdmin, nil, 200, &list)
	if !list.Running.IsNull() || len(list.Snapshots) != 1 || list.Snapshots[0].Id != run.Id || list.Snapshots[0].Kind != "manual" {
		t.Fatalf("list after = %+v", list)
	}
	wantError(t, a.call("GET", "/v1/admin/backups/nope/events", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
}
