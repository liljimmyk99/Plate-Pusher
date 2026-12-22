// Package http holds the server that implements the generated API interface.
package http

import (
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/backup"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// Server implements api.StrictServerInterface. Operations not built yet fall
// through to api.Unimplemented and answer 501.
type Server struct {
	api.Unimplemented

	version  string
	db       Pinger
	data     *sql.DB
	sessions store.Sessions
	hasher   *auth.Hasher
	lim      *limiters
	now      func() time.Time
	start    time.Time
	backups  *backup.Service
}

// Deps are the router's dependencies.
type Deps struct {
	Version string
	// DB is pinged by /healthz; nil skips the check.
	DB Pinger
	// Data is the database the store queries.
	Data *sql.DB
	Now  func() time.Time
	// Hasher hashes and checks passwords; nil uses auth.NewDefaultHasher.
	Hasher *auth.Hasher
	// Authn (auth.Middleware) wraps every route; it must not be nil.
	Authn func(http.Handler) http.Handler
	// Limits are the rate limits; nil turns them off. Body caps and write
	// deadlines always apply.
	Limits *Limits
	// BackupDir is the nightly backup folder; empty means backups are off.
	// Used only when Backups is nil.
	BackupDir string
	// Backups runs backups; main shares it with the nightly schedule.
	Backups *backup.Service
}

var _ api.StrictServerInterface = (*Server)(nil)

// NewRouter returns the API's HTTP handler built from the dependencies in d,
// with the per-IP limit, authentication and per-user limits in front. A
// missing hasher, clock or backup service gets its default. Errors a handler
// returns become the shared error body here; the store's rule errors keep
// their own status and code, and anything else is a 500 that logs only the
// error's type.
func NewRouter(d Deps) http.Handler {
	if d.Hasher == nil {
		d.Hasher = auth.NewDefaultHasher()
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	lim := newLimiters(d.Limits, d.Now)
	if d.Backups == nil {
		d.Backups = backup.NewService(d.Data, backup.Settings{Dir: d.BackupDir}, d.Now, nil)
	}
	s := &Server{
		version:  d.Version,
		db:       d.DB,
		data:     d.Data,
		sessions: store.Sessions{DB: d.Data, Now: d.Now},
		hasher:   d.Hasher,
		lim:      lim,
		now:      d.Now,
		start:    d.Now(),
		backups:  d.Backups,
	}
	strict := api.NewStrictHandlerWithOptions(s, nil, api.StrictHTTPServerOptions{
		RequestErrorHandlerFunc: func(w http.ResponseWriter, r *http.Request, err error) {
			if isTooLarge(err) {
				writeTooLarge(w, r)
				return
			}
			writeError(w, http.StatusBadRequest, api.ErrorErrorCodeInvalidRequest, "The request is malformed.")
		},
		ResponseErrorHandlerFunc: func(w http.ResponseWriter, r *http.Request, err error) {
			if isTooLarge(err) {
				writeTooLarge(w, r)
				return
			}
			if errors.Is(err, errStream) {
				// The status line is gone: abort so the client sees a failed download.
				panic(http.ErrAbortHandler)
			}
			if errors.Is(err, api.ErrNotImplemented) {
				writeError(w, http.StatusNotImplemented, api.ErrorErrorCodeNotImplemented, "This endpoint is not implemented yet.")
				return
			}
			if writeStoreError(w, err) {
				return
			}
			slog.Error("handler failed", "err_type", errType(err)) // never log err text: it may carry data
			writeError(w, http.StatusInternalServerError, api.ErrorErrorCodeInternal, "Something went wrong.")
		},
	})
	return lim.edge(withRequest(d.Authn(lim.perUser(api.HandlerWithOptions(strict, api.StdHTTPServerOptions{
		ErrorHandlerFunc: func(w http.ResponseWriter, _ *http.Request, err error) {
			writeError(w, http.StatusBadRequest, api.ErrorErrorCodeInvalidRequest, "The request is malformed.")
		},
	})))))
}
