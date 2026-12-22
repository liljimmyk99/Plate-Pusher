package backup

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Statuses of a run.
const (
	StatusRunning   = "running"
	StatusSucceeded = "succeeded"
	StatusFailed    = "failed"
)

var (
	// ErrRunning: a backup (manual or nightly) is already running.
	ErrRunning = errors.New("a backup is already running")
	// ErrOff: BACKUP_DIR is not set.
	ErrOff = errors.New("backups are off: BACKUP_DIR is not set")
)

// publishGap throttles progress events (about four a second); a step change
// and the end of a run are always published.
const publishGap = 250 * time.Millisecond

// keepRuns is how many finished runs are remembered for late subscribers
// (a failed run has no file to find them by).
const keepRuns = 20

// Settings say where snapshots go and how to show where they are.
type Settings struct {
	// Dir is BACKUP_DIR inside the container; empty turns backups off.
	Dir string
	// HostDir is BACKUP_HOST_DIR, the folder's path on the host (validated
	// by config); empty when not known.
	HostDir string
	// SSHHost is BACKUP_SSH_HOST (validated by config); empty hides the scp line.
	SSHHost string
	// GroupGID is BACKUP_GROUP_GID; 0 keeps snapshots private to the API's user.
	GroupGID int
}

// State is a run (or a snapshot found in the folder) as the API shows it.
// Paths are shown to admins only and never logged.
type State struct {
	ID           string
	Kind         string
	Status       string
	Phase        string // while running
	FileName     string
	Location     string
	HostPath     string // succeeded, with HostDir
	CopyCommand  string // succeeded, with HostDir and SSHHost
	ErrorMessage string // failed: safe text only
	StartedAt    time.Time
	FinishedAt   time.Time // zero while running, or unknown for a found snapshot
	Size         int64     // succeeded
	BytesDone    int64
	BytesTotal   int64 // 0 when not known
}

type run struct {
	state    State
	subs     map[chan State]struct{}
	finished chan struct{}
	lastPub  time.Time
}

// Service owns backup runs: one at a time, for the nightly schedule, the
// command line and the HTTP endpoint.
type Service struct {
	db  *sql.DB
	set Settings
	now func() time.Time
	log *slog.Logger
	// Tick is how often the snapshot step checks the file's size.
	Tick time.Duration

	mu   sync.Mutex
	cur  *run
	done map[string]*run
	ids  []string // done, oldest first
}

// NewService returns a service that backs up db with the settings set; now
// (the clock) and log may be nil for the defaults.
func NewService(db *sql.DB, set Settings, now func() time.Time, log *slog.Logger) *Service {
	if now == nil {
		now = time.Now
	}
	if log == nil {
		log = slog.Default()
	}
	return &Service{db: db, set: set, now: now, log: log, Tick: publishGap, done: map[string]*run{}}
}

// Enabled reports whether backups are on.
func (s *Service) Enabled() bool { return s.set.Dir != "" }

// Settings returns the service's settings.
func (s *Service) Settings() Settings { return s.set }

// Start begins a backup of the given kind in the background and returns its
// running state, or ErrOff or ErrRunning.
func (s *Service) Start(kind string) (State, error) {
	r, err := s.begin(kind)
	if err != nil {
		return State{}, err
	}
	st := r.state
	go s.execute(context.Background(), r)
	return st, nil
}

// RunNow takes a backup and waits for it. The nightly schedule gets ErrRunning
// while a manual one runs, and skips. ctx cancels the run and kind is
// KindNightly or KindManual. It returns the finished state, with an error
// holding the safe message when the run failed.
func (s *Service) RunNow(ctx context.Context, kind string) (State, error) {
	r, err := s.begin(kind)
	if err != nil {
		return State{}, err
	}
	s.execute(ctx, r)
	st, _ := s.Get(r.state.ID)
	if st.Status == StatusFailed {
		return st, errors.New(st.ErrorMessage)
	}
	return st, nil
}

// begin claims the single running slot for a backup of the given kind. It
// returns the new run, ErrOff when no folder is set, or ErrRunning when a
// backup is already going.
func (s *Service) begin(kind string) (*run, error) {
	if s.set.Dir == "" {
		return nil, ErrOff
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cur != nil {
		return nil, ErrRunning
	}
	now := s.now().UTC().Truncate(time.Second)
	name := nameFor(kind, now)
	r := &run{
		state: State{
			ID: name, Kind: kind, Status: StatusRunning, Phase: PhaseSnapshot,
			FileName: name, Location: filepath.Join(s.set.Dir, name), StartedAt: now,
		},
		subs:     map[chan State]struct{}{},
		finished: make(chan struct{}),
	}
	s.cur = r
	return r, nil
}

// execute takes the snapshot for r, a run from begin, records how it ended,
// frees the running slot, closes r.finished and logs the size or the error's
// type. ctx cancels the snapshot.
func (s *Service) execute(ctx context.Context, r *run) {
	snap, err := snapshot(ctx, s.db, s.set.Dir, r.state.FileName, s.set.GroupGID, s.Tick, func(phase string, done, total int64) {
		s.progress(r, phase, done, total)
	})
	s.mu.Lock()
	st := &r.state
	st.FinishedAt = s.now().UTC()
	st.Phase = ""
	if err != nil {
		st.Status = StatusFailed
		st.ErrorMessage = safeMessage(err)
	} else {
		st.Status = StatusSucceeded
		st.Size = snap.Size
		st.BytesDone = snap.Size
		s.addLocation(st)
	}
	s.cur = nil
	s.done[st.ID] = r
	s.ids = append(s.ids, st.ID)
	if len(s.ids) > keepRuns {
		delete(s.done, s.ids[0])
		s.ids = s.ids[1:]
	}
	close(r.finished)
	s.mu.Unlock()

	// Never a path: the size, or the error's type.
	if err != nil {
		if ctx.Err() == nil {
			cause := err
			for u := errors.Unwrap(cause); u != nil; u = errors.Unwrap(cause) {
				cause = u
			}
			s.log.Error("backup failed", "kind", r.state.Kind, "err_type", fmt.Sprintf("%T", cause))
		}
		return
	}
	s.log.Info("backup done", "kind", r.state.Kind, "size_bytes", snap.Size)
}

// safeMessage returns a failed run's error_message for err: fixed text per
// step, never the error itself (which may hold a path).
func safeMessage(err error) string {
	var pe *phaseError
	if errors.As(err, &pe) {
		switch pe.phase {
		case PhaseSave:
			return "The snapshot could not be saved. Older snapshots are untouched."
		case PhasePrune:
			return "The snapshot was saved, but older snapshots could not be removed."
		}
	}
	return "The snapshot could not be written. Older snapshots are untouched."
}

// progress records where r is (its phase, and done of total bytes) and sends
// that to its subscribers, at most once per publishGap unless the phase
// changed.
func (s *Service) progress(r *run, phase string, done, total int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st := &r.state
	changed := st.Phase != phase
	st.Phase, st.BytesDone, st.BytesTotal = phase, done, total
	now := time.Now()
	if !changed && now.Sub(r.lastPub) < publishGap {
		return
	}
	r.lastPub = now
	for ch := range r.subs {
		select {
		case ch <- *st:
		default: // a slow reader misses a progress event, never the end
		}
	}
}

// addLocation sets the host path and scp line on st, a succeeded snapshot,
// when the settings know them.
func (s *Service) addLocation(st *State) {
	if s.set.HostDir == "" {
		return
	}
	st.HostPath = path.Join(s.set.HostDir, st.FileName)
	if s.set.SSHHost != "" {
		st.CopyCommand = "scp " + s.set.SSHHost + ":" + ShellQuote(st.HostPath) + " ."
	}
}

var shellSafe = regexp.MustCompile(`^[A-Za-z0-9/._+:@%=,-]+$`)

// ShellQuote returns s, quoted for a POSIX shell when it holds anything but
// plain path characters.
func ShellQuote(s string) string {
	if shellSafe.MatchString(s) {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// fromSnapshot returns the succeeded state of sn, a snapshot file found in the
// folder.
func (s *Service) fromSnapshot(sn Snapshot) State {
	name := filepath.Base(sn.Path)
	st := State{
		ID: name, Kind: sn.Kind, Status: StatusSucceeded, FileName: name, Location: filepath.Join(s.set.Dir, name),
		StartedAt: sn.At, Size: sn.Size, BytesDone: sn.Size, BytesTotal: sn.Size,
	}
	s.addLocation(&st)
	return st
}

// List returns the run in progress (or nil) and the snapshots in the folder,
// newest first; both are empty when backups are off. A snapshot finished in
// this server's life keeps its times.
func (s *Service) List() (*State, []State, error) {
	if s.set.Dir == "" {
		return nil, nil, nil
	}
	snaps, err := List(s.set.Dir)
	if err != nil {
		return nil, nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var running *State
	if s.cur != nil {
		st := s.cur.state
		running = &st
	}
	out := make([]State, len(snaps))
	for i, sn := range snaps {
		if r, ok := s.done[filepath.Base(sn.Path)]; ok && r.state.Status == StatusSucceeded {
			out[i] = r.state
		} else {
			out[i] = s.fromSnapshot(sn)
		}
	}
	return running, out, nil
}

// Get returns the backup with this id: a run of this server's life, or a
// snapshot in the folder. The bool is false when there is neither.
func (s *Service) Get(id string) (State, bool) {
	s.mu.Lock()
	if s.cur != nil && s.cur.state.ID == id {
		defer s.mu.Unlock()
		return s.cur.state, true
	}
	if r, ok := s.done[id]; ok {
		defer s.mu.Unlock()
		return r.state, true
	}
	s.mu.Unlock()
	if s.set.Dir == "" || filepath.Base(id) != id {
		return State{}, false
	}
	at, kind, ok := parseName(id)
	if !ok {
		return State{}, false
	}
	info, err := os.Stat(filepath.Join(s.set.Dir, id))
	if err != nil || !info.Mode().IsRegular() {
		return State{}, false
	}
	return s.fromSnapshot(Snapshot{Path: filepath.Join(s.set.Dir, id), Kind: kind, At: at, Size: info.Size()}), true
}

// Subscribe follows a backup: its state now, then progress on updates until
// finished closes (then Get has the final state). An already finished one has
// finished closed. cancel stops the updates. ok is false for an unknown id. It
// returns now, the state at the time of the call, with the rest.
func (s *Service) Subscribe(id string) (now State, updates <-chan State, finished <-chan struct{}, cancel func(), ok bool) {
	s.mu.Lock()
	if r := s.cur; r != nil && r.state.ID == id {
		ch := make(chan State, 16)
		r.subs[ch] = struct{}{}
		st := r.state
		s.mu.Unlock()
		return st, ch, r.finished, func() {
			s.mu.Lock()
			delete(r.subs, ch)
			s.mu.Unlock()
		}, true
	}
	s.mu.Unlock()
	st, ok := s.Get(id)
	if !ok {
		return State{}, nil, nil, nil, false
	}
	closed := make(chan struct{})
	close(closed)
	return st, nil, closed, func() {}, true
}

// Schedule takes a nightly backup every day at hour:00 UTC until ctx ends. On
// start it takes one at once if the newest is missing or over a day old, so a
// server that was down at backup time catches up. A night when a manual
// backup is running is skipped.
func (s *Service) Schedule(ctx context.Context, hour int) {
	nightly := func() {
		if _, err := s.RunNow(ctx, KindNightly); errors.Is(err, ErrRunning) {
			s.log.Info("backup skipped", "kind", KindNightly, "reason", "running")
		}
	}
	if last, err := Latest(s.set.Dir); err == nil && (last == nil || s.now().Sub(last.At) > 24*time.Hour) {
		nightly()
	}
	for {
		t := time.NewTimer(time.Until(NextRun(s.now(), hour)))
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C:
			nightly()
		}
	}
}
