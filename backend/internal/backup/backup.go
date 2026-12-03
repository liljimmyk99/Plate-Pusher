// Package backup takes nightly snapshots of the SQLite database with
// VACUUM INTO (root AGENTS.md §10, backend/AGENTS.md "Backups"). Snapshots go
// into one folder (BACKUP_DIR), are named by their UTC time, and only the
// newest Keep are kept. Each is written under a temporary name and renamed
// when complete, so a half-written file is never mistaken for a backup.
package backup

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Keep is how many snapshots are kept.
const Keep = 14

const (
	prefix     = "plate-pusher-"
	suffix     = ".db"
	tmpPrefix  = ".tmp-"
	timeLayout = "20060102T150405Z"
)

// Snapshot is one finished backup file.
type Snapshot struct {
	Path string
	At   time.Time
	Size int64
}

// Name is the file name of a snapshot taken at t.
func Name(t time.Time) string { return prefix + t.UTC().Format(timeLayout) + suffix }

func parseName(name string) (time.Time, bool) {
	if !strings.HasPrefix(name, prefix) || !strings.HasSuffix(name, suffix) {
		return time.Time{}, false
	}
	t, err := time.Parse(timeLayout, strings.TrimSuffix(strings.TrimPrefix(name, prefix), suffix))
	return t, err == nil
}

// Run writes a snapshot of db into dir, then deletes all but the newest Keep.
// A failed run removes its temporary file and leaves the older snapshots.
func Run(ctx context.Context, db *sql.DB, dir string, now time.Time) (Snapshot, error) {
	if dir == "" {
		return Snapshot{}, errors.New("backups are off: BACKUP_DIR is not set")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return Snapshot{}, err
	}
	removeTemps(dir)
	name := Name(now)
	final := filepath.Join(dir, name)
	tmp := filepath.Join(dir, tmpPrefix+name)
	// VACUUM INTO refuses an existing file; a leftover temp was removed above.
	if _, err := db.ExecContext(ctx, `VACUUM INTO ?`, tmp); err != nil {
		os.Remove(tmp)
		return Snapshot{}, fmt.Errorf("vacuum into: %w", err)
	}
	if err := os.Rename(tmp, final); err != nil {
		os.Remove(tmp)
		return Snapshot{}, err
	}
	st, err := os.Stat(final)
	if err != nil {
		return Snapshot{}, err
	}
	if err := prune(dir); err != nil {
		return Snapshot{}, err
	}
	return Snapshot{Path: final, At: now.UTC().Truncate(time.Second), Size: st.Size()}, nil
}

// List returns the finished snapshots in dir, newest first. A missing folder
// has none.
func List(dir string) ([]Snapshot, error) {
	ents, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var out []Snapshot
	for _, e := range ents {
		at, ok := parseName(e.Name())
		if !ok || !e.Type().IsRegular() {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, Snapshot{Path: filepath.Join(dir, e.Name()), At: at, Size: info.Size()})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].At.After(out[j].At) })
	return out, nil
}

// Latest is the newest snapshot in dir, or nil when there is none.
func Latest(dir string) (*Snapshot, error) {
	all, err := List(dir)
	if err != nil || len(all) == 0 {
		return nil, err
	}
	return &all[0], nil
}

func prune(dir string) error {
	all, err := List(dir)
	if err != nil {
		return err
	}
	for i := Keep; i < len(all); i++ {
		if err := os.Remove(all[i].Path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}

func removeTemps(dir string) {
	ents, _ := os.ReadDir(dir)
	for _, e := range ents {
		if strings.HasPrefix(e.Name(), tmpPrefix) {
			os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

// NextRun is the next time at hour:00 UTC strictly after now.
func NextRun(now time.Time, hour int) time.Time {
	now = now.UTC()
	next := time.Date(now.Year(), now.Month(), now.Day(), hour, 0, 0, 0, time.UTC)
	if !next.After(now) {
		next = next.AddDate(0, 0, 1)
	}
	return next
}

// Schedule takes a snapshot every day at hour:00 UTC until ctx ends. On
// start it takes one at once if the newest is missing or over a day old, so a
// server that was down at backup time catches up. Results are logged with
// sizes and error types only.
func Schedule(ctx context.Context, db *sql.DB, dir string, hour int, now func() time.Time, log *slog.Logger) {
	run := func() {
		s, err := Run(ctx, db, dir, now())
		if err != nil {
			if ctx.Err() == nil {
				if u := errors.Unwrap(err); u != nil {
					err = u
				}
				log.Error("backup failed", "err_type", fmt.Sprintf("%T", err))
			}
			return
		}
		log.Info("backup done", "size_bytes", s.Size)
	}
	if last, err := Latest(dir); err == nil && (last == nil || now().Sub(last.At) > 24*time.Hour) {
		run()
	}
	for {
		t := time.NewTimer(time.Until(NextRun(now(), hour)))
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C:
			run()
		}
	}
}
