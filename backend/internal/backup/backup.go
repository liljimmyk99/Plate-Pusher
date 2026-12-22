// Package backup takes snapshots of the SQLite database with VACUUM INTO
// (root AGENTS.md §10, backend/AGENTS.md "Backups", docs/backups.md).
// Snapshots go into one folder (BACKUP_DIR), are named by their UTC time
// (manual ones end in -manual), and only the newest Keep are kept, nightly and
// manual together. Each is written under a temporary name and renamed when
// complete, so a half-written file is never mistaken for a backup. A Service
// runs one backup at a time for the nightly schedule, `api backup now` and
// the HTTP endpoint, and streams each run's progress to subscribers.
package backup

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// Keep is how many snapshots are kept.
const Keep = 14

// NightlyHour is when the nightly backup runs, in UTC.
const NightlyHour = 3

const (
	prefix       = "plate-pusher-"
	suffix       = ".db"
	manualSuffix = "-manual"
	tmpPrefix    = ".tmp-"
	timeLayout   = "20060102T150405Z"
)

// Kinds of backup.
const (
	KindNightly = "nightly"
	KindManual  = "manual"
)

// Steps of a run.
const (
	PhaseSnapshot = "snapshot"
	PhaseSave     = "save"
	PhasePrune    = "prune"
)

// Snapshot is one finished backup file.
type Snapshot struct {
	Path string
	Kind string
	At   time.Time
	Size int64
}

// Name returns the file name of a nightly snapshot taken at t.
func Name(t time.Time) string { return prefix + t.UTC().Format(timeLayout) + suffix }

// ManualName returns the file name of a manual snapshot taken at t.
func ManualName(t time.Time) string {
	return prefix + t.UTC().Format(timeLayout) + manualSuffix + suffix
}

// nameFor returns the file name of a snapshot of the given kind (KindManual or
// KindNightly) taken at t.
func nameFor(kind string, t time.Time) string {
	if kind == KindManual {
		return ManualName(t)
	}
	return Name(t)
}

// parseName returns a snapshot's time and kind, read from its file name; the
// bool is false when name isn't a snapshot's.
func parseName(name string) (time.Time, string, bool) {
	if !strings.HasPrefix(name, prefix) || !strings.HasSuffix(name, suffix) {
		return time.Time{}, "", false
	}
	stamp := strings.TrimSuffix(strings.TrimPrefix(name, prefix), suffix)
	kind := KindNightly
	if s, ok := strings.CutSuffix(stamp, manualSuffix); ok {
		stamp, kind = s, KindManual
	}
	t, err := time.Parse(timeLayout, stamp)
	return t, kind, err == nil
}

// modes returns the folder and file permissions: group-readable only when gid,
// the backup group (BACKUP_GROUP_GID), is above 0, so the owner's SSH user can
// copy snapshots without sudo (docs/security.md).
func modes(gid int) (dir, file os.FileMode) {
	if gid > 0 {
		return 0o750, 0o640
	}
	return 0o700, 0o600
}

// phaseError marks the step a run failed in.
type phaseError struct {
	phase string
	err   error
}

// Error returns the failed step and its cause. It may hold a path, so it is
// never shown or logged (see safeMessage).
func (e *phaseError) Error() string { return e.phase + ": " + e.err.Error() }

// Unwrap returns the cause, for errors.Is and errors.As.
func (e *phaseError) Unwrap() error { return e.err }

// progressFunc reports a step and the bytes written so far of total (0 when
// not known).
type progressFunc func(phase string, done, total int64)

// Run writes a nightly snapshot of db into dir, then deletes all but the
// newest Keep. A failed run removes its temporary file and leaves the older
// snapshots. ctx cancels the copy, and now names the file. It returns the
// snapshot written.
func Run(ctx context.Context, db *sql.DB, dir string, now time.Time) (Snapshot, error) {
	return snapshot(ctx, db, dir, Name(now), 0, 0, nil)
}

// snapshot is one run: VACUUM INTO a temporary file (polling its size every
// tick for progress), fsync it, set its mode and group, rename it, then prune.
// ctx cancels the copy, db is the live database, dir the backup folder and
// name the file's final name. gid is the group that may read it (0 for none),
// a tick of 0 turns polling off, and progress may be nil. It returns the
// snapshot, or a *phaseError naming the step that failed; the temporary file
// is then removed.
func snapshot(ctx context.Context, db *sql.DB, dir, name string, gid int, tick time.Duration, progress progressFunc) (Snapshot, error) {
	if dir == "" {
		return Snapshot{}, errors.New("backups are off: BACKUP_DIR is not set")
	}
	if progress == nil {
		progress = func(string, int64, int64) {}
	}
	fail := func(phase string, err error) (Snapshot, error) { return Snapshot{}, &phaseError{phase, err} }
	dirMode, fileMode := modes(gid)
	if err := os.MkdirAll(dir, dirMode); err != nil {
		return fail(PhaseSnapshot, err)
	}
	if gid > 0 {
		if err := groupFolder(dir, gid, dirMode); err != nil {
			return fail(PhaseSnapshot, err)
		}
	}
	removeTemps(dir)
	final := filepath.Join(dir, name)
	tmp := filepath.Join(dir, tmpPrefix+name)

	var total int64
	if err := db.QueryRowContext(ctx, `SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()`).Scan(&total); err != nil {
		return fail(PhaseSnapshot, err)
	}
	progress(PhaseSnapshot, 0, total)
	// VACUUM INTO has no progress callback, so watch the file grow.
	stop := make(chan struct{})
	var wg sync.WaitGroup
	if tick > 0 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			t := time.NewTicker(tick)
			defer t.Stop()
			for {
				select {
				case <-stop:
					return
				case <-t.C:
					if st, err := os.Stat(tmp); err == nil {
						progress(PhaseSnapshot, st.Size(), total)
					}
				}
			}
		}()
	}
	// VACUUM INTO refuses an existing file; a leftover temp was removed above.
	_, err := db.ExecContext(ctx, `VACUUM INTO ?`, tmp)
	close(stop)
	wg.Wait()
	if err != nil {
		os.Remove(tmp)
		return fail(PhaseSnapshot, fmt.Errorf("vacuum into: %w", err))
	}

	st, err := os.Stat(tmp)
	if err != nil {
		os.Remove(tmp)
		return fail(PhaseSave, err)
	}
	progress(PhaseSave, st.Size(), total)
	if err := save(tmp, final, gid, fileMode); err != nil {
		os.Remove(tmp)
		return fail(PhaseSave, err)
	}

	progress(PhasePrune, st.Size(), total)
	if err := prune(dir); err != nil {
		return fail(PhasePrune, err)
	}
	at, kind, _ := parseName(name)
	return Snapshot{Path: final, Kind: kind, At: at, Size: st.Size()}, nil
}

// save makes the temporary file durable and private (or group-readable), then
// gives it its final name. tmp and final are paths in the same folder, gid is
// the group to give the file to (0 leaves it) and mode its permissions. It
// returns the first error, leaving tmp in place.
func save(tmp, final string, gid int, mode os.FileMode) error {
	f, err := os.Open(tmp)
	if err != nil {
		return err
	}
	err = f.Sync()
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	if err := os.Chmod(tmp, mode); err != nil {
		return err
	}
	if gid > 0 {
		if err := os.Chown(tmp, -1, gid); err != nil {
			return err
		}
	}
	return os.Rename(tmp, final)
}

// groupFolder gives the folder the backup group and mode, keeping a setgid bit
// the host set (docs/backups.md uses 2750 so new files keep the group). dir is
// the backup folder, gid the group and mode the permission bits. It returns an
// error when the folder can't be read or changed.
func groupFolder(dir string, gid int, mode os.FileMode) error {
	st, err := os.Stat(dir)
	if err != nil {
		return err
	}
	if err := os.Chown(dir, -1, gid); err != nil {
		return err
	}
	return os.Chmod(dir, mode|st.Mode()&fs.ModeSetgid)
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
		at, kind, ok := parseName(e.Name())
		if !ok || !e.Type().IsRegular() {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, Snapshot{Path: filepath.Join(dir, e.Name()), Kind: kind, At: at, Size: info.Size()})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At.After(out[j].At) })
	return out, nil
}

// Latest returns the newest snapshot in dir, or nil when there is none.
func Latest(dir string) (*Snapshot, error) {
	all, err := List(dir)
	if err != nil || len(all) == 0 {
		return nil, err
	}
	return &all[0], nil
}

// prune deletes all but the newest Keep snapshots in dir. It returns the first
// error; a file already gone isn't one.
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

// removeTemps deletes the temporary files earlier, interrupted runs left in
// dir. Errors are ignored: VACUUM INTO fails if one that matters remains.
func removeTemps(dir string) {
	ents, _ := os.ReadDir(dir)
	for _, e := range ents {
		if strings.HasPrefix(e.Name(), tmpPrefix) {
			os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

// NextRun returns the next time at hour:00 UTC strictly after now.
func NextRun(now time.Time, hour int) time.Time {
	now = now.UTC()
	next := time.Date(now.Year(), now.Month(), now.Day(), hour, 0, 0, 0, time.UTC)
	if !next.After(now) {
		next = next.AddDate(0, 0, 1)
	}
	return next
}
