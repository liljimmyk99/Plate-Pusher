package http

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/backup"
	"github.com/liljimmyk99/plate-pusher/backend/internal/logging"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// Back up now (docs/backups.md). The routes are under /v1/admin/, so the auth
// middleware has already refused members (403 admin_required). Paths and the
// SSH host appear only in these admin responses, never in logs.

// optStr returns s as a pointer, nil when it is empty.
func optStr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

// toBackupRun returns the backup st as the API sends it, with null for what
// isn't known yet.
func toBackupRun(st backup.State) api.BackupRun {
	out := api.BackupRun{
		Id: st.ID, Kind: api.BackupRunKind(st.Kind), Status: api.BackupRunStatus(st.Status), StartedAt: &st.StartedAt,
		FileName: st.FileName, Location: st.Location, BytesDone: st.BytesDone,
		HostPath: nullableOf(optStr(st.HostPath)), CopyCommand: nullableOf(optStr(st.CopyCommand)),
		ErrorMessage: nullableOf(optStr(st.ErrorMessage)),
		FinishedAt:   nullableOf[api.Timestamp](nil),
		SizeBytes:    nullableOf[int64](nil),
		BytesTotal:   nullableOf[int64](nil),
		DurationMs:   nullableOf[int64](nil),
		Phase:        nullableOf[api.BackupPhase](nil),
	}
	if !st.FinishedAt.IsZero() {
		out.FinishedAt = nullableOf(&st.FinishedAt)
		ms := st.FinishedAt.Sub(st.StartedAt).Milliseconds()
		out.DurationMs = nullableOf(&ms)
	}
	if st.Status == backup.StatusSucceeded {
		out.SizeBytes = nullableOf(&st.Size)
	}
	if st.BytesTotal > 0 {
		out.BytesTotal = nullableOf(&st.BytesTotal)
	}
	if st.Phase != "" {
		p := api.BackupPhase(st.Phase)
		out.Phase = nullableOf(&p)
	}
	return out
}

// ListAdminBackups implements GET /v1/admin/backups: it lists the snapshots
// and any backup running now, with the folder and the next nightly run. It
// returns the list, with enabled false when backups are off.
func (s *Server) ListAdminBackups(_ context.Context, _ api.ListAdminBackupsRequestObject) (api.ListAdminBackupsResponseObject, error) {
	set := s.backups.Settings()
	out := api.BackupList{
		Enabled: s.backups.Enabled(), Snapshots: []api.BackupRun{},
		Folder: nullableOf(optStr(set.Dir)), HostFolder: nullableOf[string](nil),
		Running: nullableOf[api.BackupRun](nil), NextNightlyAt: nullableOf[api.Timestamp](nil),
	}
	if !out.Enabled {
		return api.ListAdminBackups200JSONResponse(out), nil
	}
	out.HostFolder = nullableOf(optStr(set.HostDir))
	next := backup.NextRun(s.now(), backup.NightlyHour)
	out.NextNightlyAt = nullableOf(&next)
	running, snaps, err := s.backups.List()
	if err != nil {
		return nil, err
	}
	if running != nil {
		r := toBackupRun(*running)
		out.Running = nullableOf(&r)
	}
	for _, sn := range snaps {
		out.Snapshots = append(out.Snapshots, toBackupRun(sn))
	}
	return api.ListAdminBackups200JSONResponse(out), nil
}

// StartAdminBackup implements POST /v1/admin/backups: it starts a manual
// backup in the background. ctx carries the signed-in user. It returns the
// running backup (202), 409 backups_off, or 409 backup_running.
func (s *Server) StartAdminBackup(ctx context.Context, _ api.StartAdminBackupRequestObject) (api.StartAdminBackupResponseObject, error) {
	st, err := s.backups.Start(backup.KindManual)
	switch {
	case errors.Is(err, backup.ErrOff):
		return nil, &store.RuleError{Status: http.StatusConflict, Code: "backups_off", Message: "Backups are off: the server has no backup folder."}
	case errors.Is(err, backup.ErrRunning):
		return nil, &store.RuleError{Status: http.StatusConflict, Code: "backup_running", Message: "A backup is already running."}
	case err != nil:
		return nil, err
	}
	logAdminAction(ctx, logging.ActionBackupStarted, 0)
	return api.StartAdminBackup202JSONResponse(toBackupRun(st)), nil
}

// StreamAdminBackupEvents implements GET /v1/admin/backups/{id}/events: it
// follows a backup as Server-Sent Events. ctx carries the signed-in user and
// req the request. It returns the stream, or 404 for an unknown backup.
func (s *Server) StreamAdminBackupEvents(ctx context.Context, req api.StreamAdminBackupEventsRequestObject) (api.StreamAdminBackupEventsResponseObject, error) {
	now, updates, finished, cancel, ok := s.backups.Subscribe(req.Id)
	if !ok {
		return nil, store.ErrNotFound
	}
	return backupEvents{ctx: ctx, s: s, id: req.Id, now: now, updates: updates, finished: finished, cancel: cancel}, nil
}

// backupEvents writes Server-Sent Events: progress while running, then one
// finished event. Each write has its own deadline (the route has none), and
// the stream stops when the client goes away.
type backupEvents struct {
	ctx      context.Context
	s        *Server
	id       string
	now      backup.State
	updates  <-chan backup.State
	finished <-chan struct{}
	cancel   func()
}

// VisitStreamAdminBackupEventsResponse writes the event stream to w: a
// progress event per update, then one finished event. It returns when the
// backup finishes or the client goes away, with errStream when a write fails.
func (e backupEvents) VisitStreamAdminBackupEventsResponse(w http.ResponseWriter) error {
	defer e.cancel()
	rc := http.NewResponseController(w)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	send := func(event string, st backup.State) error {
		_ = rc.SetWriteDeadline(time.Now().Add(writeTimeout))
		data, err := json.Marshal(toBackupRun(st))
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event, data); err != nil {
			return errStream
		}
		if err := rc.Flush(); err != nil {
			return errStream
		}
		return nil
	}
	if e.now.Status == backup.StatusRunning {
		if err := send("progress", e.now); err != nil {
			return err
		}
	}
	for {
		select {
		case <-e.ctx.Done():
			return nil
		case st := <-e.updates:
			if err := send("progress", st); err != nil {
				return err
			}
		case <-e.finished:
			for drained := false; !drained; {
				select {
				case st := <-e.updates:
					if err := send("progress", st); err != nil {
						return err
					}
				default:
					drained = true
				}
			}
			final, _ := e.s.backups.Get(e.id)
			return send("finished", final)
		}
	}
}
