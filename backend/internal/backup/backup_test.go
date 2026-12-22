package backup

import (
	"bytes"
	"context"
	"database/sql"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

var t0 = time.Date(2026, 12, 3, 3, 0, 0, 0, time.UTC)

// newDB returns a migrated database with one generic user, in a temporary folder
// of t. It is closed when the test ends, and any error fails t.
func newDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := store.Open(filepath.Join(t.TempDir(), "app.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if err := store.Migrate(context.Background(), db); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO users (username, password_hash) VALUES ('generic', 'x')`); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestSnapshotOpensAsAValidDatabase(t *testing.T) {
	db := newDB(t)
	dir := filepath.Join(t.TempDir(), "backups")
	s, err := Run(context.Background(), db, dir, t0)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(s.Path) != "plate-pusher-20261203T030000Z.db" || !s.At.Equal(t0) || s.Size == 0 {
		t.Fatalf("snapshot = %+v", s)
	}
	snap, err := store.Open(s.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer snap.Close()
	var check string
	if err := snap.QueryRow(`PRAGMA integrity_check`).Scan(&check); err != nil || check != "ok" {
		t.Fatalf("integrity_check = %q, %v", check, err)
	}
	var name string
	if err := snap.QueryRow(`SELECT username FROM users`).Scan(&name); err != nil || name != "generic" {
		t.Fatalf("user in snapshot = %q, %v", name, err)
	}
	last, err := Latest(dir)
	if err != nil || last == nil || last.Path != s.Path || last.Size != s.Size {
		t.Fatalf("latest = %+v, %v", last, err)
	}
}

func TestOnlyTheNewest14AreKept(t *testing.T) {
	db := newDB(t)
	dir := t.TempDir()
	// Unrelated files in the folder are never touched.
	os.WriteFile(filepath.Join(dir, "README"), []byte("x"), 0o600)
	for i := range 20 {
		if _, err := Run(context.Background(), db, dir, t0.AddDate(0, 0, i)); err != nil {
			t.Fatal(err)
		}
	}
	all, err := List(dir)
	if err != nil || len(all) != Keep {
		t.Fatalf("kept %d, %v", len(all), err)
	}
	if !all[0].At.Equal(t0.AddDate(0, 0, 19)) || !all[Keep-1].At.Equal(t0.AddDate(0, 0, 6)) {
		t.Fatalf("kept %v … %v", all[0].At, all[Keep-1].At)
	}
	if _, err := os.Stat(filepath.Join(dir, "README")); err != nil {
		t.Fatal("pruning removed an unrelated file")
	}
}

func TestAFailedRunLeavesNoPartialFile(t *testing.T) {
	db := newDB(t)
	dir := t.TempDir()
	good, err := Run(context.Background(), db, dir, t0)
	if err != nil {
		t.Fatal(err)
	}
	// A leftover temporary file from a crash is cleared by the next run.
	os.WriteFile(filepath.Join(dir, tmpPrefix+Name(t0.Add(time.Hour))), []byte("half"), 0o600)
	db.Close() // the next VACUUM INTO fails
	if _, err := Run(context.Background(), db, dir, t0.AddDate(0, 0, 1)); err == nil {
		t.Fatal("run on a closed database succeeded")
	}
	ents, _ := os.ReadDir(dir)
	if len(ents) != 1 || ents[0].Name() != filepath.Base(good.Path) {
		var names []string
		for _, e := range ents {
			names = append(names, e.Name())
		}
		t.Fatalf("folder after a failed run = %v", names)
	}
}

func TestOffWithoutAFolder(t *testing.T) {
	if _, err := Run(context.Background(), newDB(t), "", t0); err == nil {
		t.Fatal("ran without BACKUP_DIR")
	}
	if s, err := Latest(filepath.Join(t.TempDir(), "missing")); s != nil || err != nil {
		t.Fatalf("missing folder = %+v, %v", s, err)
	}
}

func TestNextRun(t *testing.T) {
	for _, c := range []struct{ now, want time.Time }{
		{t0.Add(-time.Minute), t0},
		{t0, t0.AddDate(0, 0, 1)},
		{t0.Add(5 * time.Hour), t0.AddDate(0, 0, 1)},
	} {
		if got := NextRun(c.now, 3); !got.Equal(c.want) {
			t.Errorf("NextRun(%v) = %v, want %v", c.now, got, c.want)
		}
	}
}

// On start the schedule catches up when the newest snapshot is over a day old,
// and logs only the size.
func TestScheduleCatchesUpOnStart(t *testing.T) {
	db := newDB(t)
	dir := t.TempDir()
	if _, err := Run(context.Background(), db, dir, t0.AddDate(0, 0, -2)); err != nil {
		t.Fatal(err)
	}
	var logs bytes.Buffer
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		NewService(db, Settings{Dir: dir}, func() time.Time { return t0.Add(time.Hour) }, slog.New(slog.NewJSONHandler(&logs, nil))).Schedule(ctx, NightlyHour)
		close(done)
	}()
	deadline := time.Now().Add(5 * time.Second)
	for {
		all, _ := List(dir)
		if len(all) == 2 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("no catch-up snapshot")
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	<-done
	if !strings.Contains(logs.String(), `"msg":"backup done"`) || strings.Contains(logs.String(), dir) {
		t.Fatalf("logs = %s", logs.String())
	}
}
