package http

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/imports"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// GetExportStatus implements GET /v1/exports/status: it reads when each kind
// of export was last made. ctx carries the signed-in user. It returns the
// times, null for never.
func (s *Server) GetExportStatus(ctx context.Context, _ api.GetExportStatusRequestObject) (api.GetExportStatusResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	csv, backup, err := store.LastExports(ctx, s.data, uid)
	if err != nil {
		return nil, err
	}
	out := api.ExportStatus{BackupJson: nullableOf[api.Timestamp](nil), WorkoutsCsv: nullableOf[api.Timestamp](nil)}
	if csv != nil {
		out.WorkoutsCsv = nullableOf(tsOf(*csv))
	}
	if backup != nil {
		out.BackupJson = nullableOf(tsOf(*backup))
	}
	return api.GetExportStatus200JSONResponse(out), nil
}

// exportDates returns the optional from and to query dates as YYYY-MM-DD, ""
// when left out, or a 400 when from is after to.
func exportDates(from, to *api.Date) (string, string, error) {
	var f, t string
	if from != nil {
		f = from.Format("2006-01-02")
	}
	if to != nil {
		t = to.Format("2006-01-02")
	}
	if f != "" && t != "" && f > t {
		return "", "", &store.ValidationError{Field: "from", Issue: "must not be after to"}
	}
	return f, t, nil
}

// errStream marks a download that failed after its headers were sent. The
// response can't change its status any more, so the server aborts the
// connection and the client sees a failed download, not a short "valid" file.
var errStream = errors.New("export stream failed")

// streamExport runs write on a pipe so the response streams while the store
// reads, and records the export of this kind for userID once everything was
// written. A failure mid-stream ends the response with an error (the client
// sees a truncated download) and logs only the event, never any content. It
// returns the reading end of the pipe.
func (s *Server) streamExport(userID int64, kind string, write func(w io.Writer) error) io.Reader {
	pr, pw := io.Pipe()
	go func() {
		err := write(pw)
		if err == nil {
			err = store.RecordExport(context.Background(), s.data, userID, kind)
		}
		if err != nil {
			slog.Error("export failed", "kind", kind, "err_type", errType(err))
		}
		if err != nil {
			err = errStream
		}
		_ = pw.CloseWithError(err)
	}()
	return pr
}

// ExportWorkoutsCsv implements GET /v1/exports/workouts.csv: it streams the
// workout log as CSV, for an optional date range. ctx carries the signed-in
// user and req the request. It returns the download, or 400 when from is after
// to.
func (s *Server) ExportWorkoutsCsv(ctx context.Context, req api.ExportWorkoutsCsvRequestObject) (api.ExportWorkoutsCsvResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	from, to, err := exportDates(req.Params.From, req.Params.To)
	if err != nil {
		return nil, err
	}
	body := s.streamExport(uid, store.ExportWorkoutsCSV, func(w io.Writer) error {
		cw, err := imports.NewCSVWriter(w)
		if err != nil {
			return err
		}
		if err := store.StreamExportEntries(ctx, s.data, uid, from, to, cw.Write); err != nil {
			return err
		}
		return cw.Flush()
	})
	cd := `attachment; filename="plate-pusher-workouts.csv"`
	return api.ExportWorkoutsCsv200TextcsvResponse{Body: body, Headers: api.ExportWorkoutsCsv200ResponseHeaders{ContentDisposition: &cd}}, nil
}

// backupResponse streams the JSON backup straight into the response.
type backupResponse struct {
	ctx    context.Context
	s      *Server
	userID int64
}

// VisitExportBackupJsonResponse writes the backup to w and records the export.
// It returns errStream when a read or write fails, after logging only the
// event.
func (r backupResponse) VisitExportBackupJsonResponse(w http.ResponseWriter) error {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Disposition", `attachment; filename="plate-pusher-backup.json"`)
	w.WriteHeader(http.StatusOK)
	err := store.WriteBackup(r.ctx, r.s.data, r.userID, w)
	if err == nil {
		err = store.RecordExport(context.Background(), r.s.data, r.userID, store.ExportBackupJSON)
	}
	if err != nil {
		slog.Error("export failed", "kind", store.ExportBackupJSON, "err_type", errType(err))
		return errStream
	}
	return nil
}

// ExportBackupJson implements GET /v1/exports/backup.json: it streams the
// user's full backup as JSON. ctx carries the signed-in user. It returns the
// download.
func (s *Server) ExportBackupJson(ctx context.Context, _ api.ExportBackupJsonRequestObject) (api.ExportBackupJsonResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	return backupResponse{ctx: ctx, s: s, userID: uid}, nil
}
