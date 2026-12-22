package backup

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

func TestManualNamesParseSortAndPruneWithNightly(t *testing.T) {
	if at, kind, ok := parseName("plate-pusher-20261214T101500Z-manual.db"); !ok || kind != KindManual || !at.Equal(time.Date(2026, 12, 14, 10, 15, 0, 0, time.UTC)) {
		t.Fatalf("manual = %v %q %v", at, kind, ok)
	}
	if _, kind, ok := parseName(Name(t0)); !ok || kind != KindNightly {
		t.Fatalf("nightly = %q %v", kind, ok)
	}
	for _, bad := range []string{"plate-pusher-x-manual.db", "plate-pusher-20261214T101500Z-other.db", ".tmp-" + ManualName(t0)} {
		if _, _, ok := parseName(bad); ok {
			t.Errorf("parsed %q", bad)
		}
	}
	db := newDB(t)
	dir := t.TempDir()
	// Twenty alternating nightly and manual snapshots, an hour apart.
	for i := range 20 {
		name := nameFor([]string{KindNightly, KindManual}[i%2], t0.Add(time.Duration(i)*time.Hour))
		if _, err := snapshot(context.Background(), db, dir, name, 0, 0, nil); err != nil {
			t.Fatal(err)
		}
	}
	all, err := List(dir)
	if err != nil || len(all) != Keep {
		t.Fatalf("kept %d, %v", len(all), err)
	}
	if all[0].Kind != KindManual || filepath.Base(all[0].Path) != ManualName(t0.Add(19*time.Hour)) || !all[Keep-1].At.Equal(t0.Add(6*time.Hour)) {
		t.Fatalf("kept %+v … %+v", all[0], all[Keep-1])
	}
}

func TestModesWithAndWithoutTheBackupGroup(t *testing.T) {
	db := newDB(t)
	plain := filepath.Join(t.TempDir(), "plain")
	s, err := snapshot(context.Background(), db, plain, Name(t0), 0, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	if st, _ := os.Stat(s.Path); st.Mode().Perm() != 0o600 {
		t.Fatalf("file mode = %v", st.Mode())
	}
	if st, _ := os.Stat(plain); st.Mode().Perm() != 0o700 {
		t.Fatalf("folder mode = %v", st.Mode())
	}

	gid := os.Getgid() // a group this test can give files to
	grouped := filepath.Join(t.TempDir(), "grouped")
	s, err = snapshot(context.Background(), db, grouped, ManualName(t0), gid, 0, nil)
	if err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]os.FileMode{s.Path: 0o640, grouped: 0o750} {
		st, err := os.Stat(path)
		if err != nil || st.Mode().Perm() != want || int(st.Sys().(*syscall.Stat_t).Gid) != gid {
			t.Fatalf("%s: mode %v gid %d, want %v %d (%v)", filepath.Base(path), st.Mode(), st.Sys().(*syscall.Stat_t).Gid, want, gid, err)
		}
	}
}

// syncBuffer is a log buffer the service's goroutines and the test share.
type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

// Write appends p to the buffer under the lock and returns the number of bytes
// written and any error.
func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.b.Write(p)
}

// String returns everything written so far, read under the lock.
func (b *syncBuffer) String() string { b.mu.Lock(); defer b.mu.Unlock(); return b.b.String() }

// newService returns a service on a new database, whose nightly and manual runs
// share one folder, and the buffer its JSON logs go to. set holds its settings
// (an empty Dir becomes a temporary folder of t), and its clock is fixed at t0.
func newService(t *testing.T, set Settings) (*Service, *syncBuffer) {
	t.Helper()
	var logs syncBuffer
	if set.Dir == "" {
		set.Dir = t.TempDir()
	}
	s := NewService(newDB(t), set, func() time.Time { return t0 }, slog.New(slog.NewJSONHandler(&logs, nil)))
	return s, &logs
}

func TestOneRunAtATime(t *testing.T) {
	s, logs := newService(t, Settings{})
	r, err := s.begin(KindManual)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Start(KindManual); !errors.Is(err, ErrRunning) {
		t.Fatalf("second manual = %v", err)
	}
	// The nightly run (here the catch-up at start) skips while a manual one runs.
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { s.Schedule(ctx, NightlyHour); close(done) }()
	deadline := time.Now().Add(5 * time.Second)
	for !strings.Contains(logs.String(), "backup skipped") {
		if time.Now().After(deadline) {
			t.Fatal("the nightly run didn't skip")
		}
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
	<-done
	s.execute(context.Background(), r)
	if all, _ := List(s.set.Dir); len(all) != 1 || all[0].Kind != KindManual {
		t.Fatalf("snapshots = %+v", all)
	}
	// Once it finished, the next one may start.
	if _, err := s.RunNow(context.Background(), KindNightly); err != nil {
		t.Fatal(err)
	}

	off := NewService(newDB(t), Settings{}, nil, nil)
	if _, err := off.Start(KindManual); !errors.Is(err, ErrOff) {
		t.Fatalf("off = %v", err)
	}
}

func TestProgressInStepOrderThenFinished(t *testing.T) {
	s, logs := newService(t, Settings{HostDir: "/srv/pp/backups", SSHHost: "macmini"})
	r, err := s.begin(KindManual)
	if err != nil {
		t.Fatal(err)
	}
	now, updates, finished, cancel, ok := s.Subscribe(r.state.ID)
	if !ok || now.Status != StatusRunning || now.Phase != PhaseSnapshot || now.HostPath != "" {
		t.Fatalf("subscribe = %+v %v", now, ok)
	}
	defer cancel()
	s.execute(context.Background(), r)
	<-finished
	var phases []string
	for drained := false; !drained; {
		select {
		case st := <-updates:
			if len(phases) == 0 || phases[len(phases)-1] != st.Phase {
				phases = append(phases, st.Phase)
			}
			if st.HostPath != "" || st.CopyCommand != "" {
				t.Fatalf("location while running: %+v", st)
			}
		default:
			drained = true
		}
	}
	if strings.Join(phases, ",") != "snapshot,save,prune" {
		t.Fatalf("phases = %v", phases)
	}
	final, ok := s.Get(r.state.ID)
	want := "/srv/pp/backups/" + ManualName(t0)
	if !ok || final.Status != StatusSucceeded || final.Size == 0 || final.HostPath != want ||
		final.CopyCommand != "scp macmini:"+want+" ." || final.Location != filepath.Join(s.set.Dir, ManualName(t0)) {
		t.Fatalf("final = %+v", final)
	}
	if strings.Contains(logs.String(), s.set.Dir) || strings.Contains(logs.String(), "/srv") || !strings.Contains(logs.String(), `"msg":"backup done"`) {
		t.Fatalf("logs = %s", logs)
	}

	// A late subscriber gets finished at once, from memory or from the folder.
	for _, svc := range []*Service{s, NewService(s.db, s.set, nil, nil)} {
		st, _, fin, _, ok := svc.Subscribe(r.state.ID)
		select {
		case <-fin:
		default:
			t.Fatal("finished is not closed")
		}
		if !ok || st.Status != StatusSucceeded || st.CopyCommand == "" {
			t.Fatalf("late = %+v %v", st, ok)
		}
	}
	for _, id := range []string{"nope", "../" + ManualName(t0), ManualName(t0.Add(time.Hour))} {
		if _, _, _, _, ok := s.Subscribe(id); ok {
			t.Errorf("subscribed to %q", id)
		}
	}
}

func TestLocationOnlyOnSuccessAndWhenConfigured(t *testing.T) {
	// No host folder: the container path only. No SSH host: no scp line.
	for _, set := range []Settings{{}, {HostDir: "/srv/a b/it's"}} {
		s, _ := newService(t, set)
		st, err := s.RunNow(context.Background(), KindManual)
		if err != nil {
			t.Fatal(err)
		}
		if st.CopyCommand != "" || (set.HostDir == "") != (st.HostPath == "") {
			t.Fatalf("%+v: %+v", set, st)
		}
	}
	s, _ := newService(t, Settings{HostDir: "/srv/a b/it's", SSHHost: "me@macmini"})
	st, err := s.RunNow(context.Background(), KindManual)
	if err != nil || st.CopyCommand != `scp me@macmini:'/srv/a b/it'\''s/`+ManualName(t0)+`' .` {
		t.Fatalf("copy = %q, %v", st.CopyCommand, err)
	}

	// A failed run: a safe message, no location, no path in the logs.
	s, logs := newService(t, Settings{HostDir: "/srv/pp", SSHHost: "macmini"})
	s.db.Close()
	st, err = s.RunNow(context.Background(), KindManual)
	if err == nil || st.Status != StatusFailed || st.HostPath != "" || st.CopyCommand != "" || st.ErrorMessage == "" ||
		strings.Contains(st.ErrorMessage, "/") || strings.Contains(logs.String(), s.set.Dir) || !strings.Contains(logs.String(), "backup failed") {
		t.Fatalf("failed = %+v, %v; logs %s", st, err, logs)
	}
	if ents, _ := os.ReadDir(s.set.Dir); len(ents) != 0 {
		t.Fatalf("left %d files", len(ents))
	}
}

func TestShellQuote(t *testing.T) {
	for in, want := range map[string]string{
		"/srv/pp/backups/x.db": "/srv/pp/backups/x.db",
		"/srv/a b":             "'/srv/a b'",
		"/srv/$(rm -rf)":       "'/srv/$(rm -rf)'",
		"/srv/it's":            `'/srv/it'\''s'`,
	} {
		if got := ShellQuote(in); got != want {
			t.Errorf("ShellQuote(%q) = %q, want %q", in, got, want)
		}
	}
}
