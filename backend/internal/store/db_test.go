package store

import (
	"context"
	"database/sql"
	"io/fs"
	"path/filepath"
	"testing"
	"testing/fstest"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/migrations"
)

func TestPragmas(t *testing.T) {
	db := NewTestDB(t)
	// Use several pooled connections to prove the DSN applies to each.
	for i := 0; i < 3; i++ {
		conn, err := db.Conn(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		// check reports a test error unless the connection's pragma has the
		// value want.
		check := func(pragma string, want any) {
			var got any
			if err := conn.QueryRowContext(context.Background(), "PRAGMA "+pragma).Scan(&got); err != nil {
				t.Fatal(err)
			}
			if got != want {
				t.Errorf("%s = %v, want %v", pragma, got, want)
			}
		}
		check("foreign_keys", int64(1))
		check("journal_mode", "wal")
		check("busy_timeout", int64(5000))
		check("synchronous", int64(1))
	}
}

// A fresh database migrates from zero, and running again is a no-op.
func TestMigrateFromZeroAndIdempotent(t *testing.T) {
	db := NewTestDB(t)
	if err := Migrate(context.Background(), db); err != nil {
		t.Fatal(err)
	}
	files, _ := fs.Glob(migrations.FS, "*.sql")
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM schema_migrations`).Scan(&n); err != nil || n != len(files) || n == 0 {
		t.Fatalf("applied = %d (want %d), %v", n, len(files), err)
	}
}

// openEmpty returns a database with no migrations applied, in a temporary folder
// of t. It is closed when the test ends, and an error fails t.
func openEmpty(t *testing.T) *sql.DB {
	t.Helper()
	db, err := Open(filepath.Join(t.TempDir(), "m.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func TestMigrateAppliesInOrderOnce(t *testing.T) {
	db := openEmpty(t)
	ctx := context.Background()
	fsys := fstest.MapFS{
		"0002_b.sql": {Data: []byte(`INSERT INTO t (v) VALUES ('b');`)},
		"0001_a.sql": {Data: []byte(`CREATE TABLE t (v TEXT NOT NULL); INSERT INTO t (v) VALUES ('a');`)},
	}
	for i := 0; i < 2; i++ {
		if err := migrate(ctx, db, fsys); err != nil {
			t.Fatal(err)
		}
	}
	var got string
	if err := db.QueryRow(`SELECT group_concat(v, '') FROM t`).Scan(&got); err != nil || got != "ab" {
		t.Fatalf("rows = %q, %v", got, err)
	}
	// A new file is picked up on the next run; the applied ones are not re-run.
	fsys["0003_c.sql"] = &fstest.MapFile{Data: []byte(`INSERT INTO t (v) VALUES ('c');`)}
	if err := migrate(ctx, db, fsys); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT group_concat(v, '') FROM t`).Scan(&got); err != nil || got != "abc" {
		t.Fatalf("rows = %q, %v", got, err)
	}
}

// A failing migration rolls back entirely and is not recorded.
func TestMigrateFailureRollsBack(t *testing.T) {
	db := openEmpty(t)
	ctx := context.Background()
	fsys := fstest.MapFS{
		"0001_a.sql":   {Data: []byte(`CREATE TABLE t (v TEXT NOT NULL);`)},
		"0002_bad.sql": {Data: []byte(`INSERT INTO t (v) VALUES ('x'); INSERT INTO nope VALUES (1);`)},
	}
	if err := migrate(ctx, db, fsys); err == nil {
		t.Fatal("expected an error")
	}
	var rows, applied int
	db.QueryRow(`SELECT count(*) FROM t`).Scan(&rows)
	db.QueryRow(`SELECT count(*) FROM schema_migrations`).Scan(&applied)
	if rows != 0 || applied != 1 {
		t.Fatalf("rows = %d, applied = %d; want 0 and 1", rows, applied)
	}
}

// A transaction that reads before it writes still commits when another
// connection writes meanwhile (every request updates its session).
func TestReadThenWriteTransactionSurvivesAnotherWriter(t *testing.T) {
	db := NewTestDB(t)
	ctx := context.Background()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	var n int
	if err := tx.QueryRow(`SELECT count(*) FROM schema_migrations`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	other := make(chan error, 1)
	go func() {
		_, err := db.Exec(`UPDATE schema_migrations SET applied_at = applied_at || 'x'`)
		other <- err
	}()
	select {
	case err := <-other:
		t.Errorf("the other write didn't wait (err %v)", err)
		other <- err
	case <-time.After(100 * time.Millisecond):
	}
	if _, err := tx.Exec(`UPDATE schema_migrations SET applied_at = applied_at || 'x'`); err != nil {
		t.Fatalf("write after read: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := <-other; err != nil {
		t.Fatalf("the other write: %v", err)
	}
}

// writerFunc is a function used as an io.Writer.
type writerFunc func(p []byte) (int, error)

// Write calls f with p and returns its result.
func (f writerFunc) Write(p []byte) (int, error) { return f(p) }

// A backup download, however slow, doesn't hold up saves.
func TestWriteBackupDoesNotBlockWrites(t *testing.T) {
	db := NewTestDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	calls := 0
	err := WriteBackup(ctx, db, 1, writerFunc(func(p []byte) (int, error) {
		calls++
		_, err := db.ExecContext(ctx, `UPDATE schema_migrations SET applied_at = applied_at || 'x'`)
		return len(p), err
	}))
	if err != nil || calls == 0 {
		t.Fatalf("backup with a write during it: %v (%d writes)", err, calls)
	}
}
