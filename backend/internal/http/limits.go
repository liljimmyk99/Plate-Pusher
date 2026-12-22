package http

import (
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/clientip"
	"github.com/liljimmyk99/plate-pusher/backend/internal/logging"
	"github.com/liljimmyk99/plate-pusher/backend/internal/ratelimit"
)

// maxBody caps every request body (root AGENTS.md §8, docs/security.md). The
// proxy's own cap (deploy/plate-pusher.caddy) is higher, so the API's JSON 413
// is what clients normally see.
const maxBody int64 = 1 << 20

// writeTimeout is the write deadline for ordinary responses. Streaming routes
// get none. A var so tests can shorten it.
var writeTimeout = 30 * time.Second

// Limits are the rate limits. A nil *Limits in Deps turns rate limiting off
// (the handler tests make many requests); main always passes DefaultLimits.
type Limits struct {
	// PerIP applies to every request, before the token is verified.
	PerIP ratelimit.Rule
	// PerUser applies to every authenticated request.
	PerUser ratelimit.Rule
	// Expensive applies per user, on top of PerUser, to expensiveRoute.
	Expensive ratelimit.Rule
	// Login applies per username (lowercased, known or not) to POST
	// /v1/auth/login, on top of PerIP. A zero Burst uses DefaultLimits.Login.
	Login ratelimit.Rule
	// Lockout locks a username (known or not) after Threshold failed sign-ins
	// in a row, until Duration passes; a success resets the count. A zero
	// Threshold uses DefaultLimits.Lockout.
	Lockout ratelimit.LockoutRule
}

// DefaultLimits leave room for a page that fires a dozen queries at once.
var DefaultLimits = Limits{
	PerIP:     ratelimit.Rule{Rate: 20, Burst: 40},
	PerUser:   ratelimit.Rule{Rate: 10, Burst: 60},
	Expensive: ratelimit.Rule{Rate: 1.0 / 10, Burst: 5},
	Login:     ratelimit.Rule{Rate: 1.0 / 12, Burst: 8},
	Lockout:   ratelimit.LockoutRule{Threshold: 10, Duration: 15 * time.Minute},
}

const limiterIdle = 10 * time.Minute

type limiters struct {
	ip, user, expensive, login *ratelimit.Limiter
	lockout                    *ratelimit.Lockout
	now                        func() time.Time
}

// newLimiters returns the rate limiters for the rules in l, with the default
// sign-in rules where l leaves them out, or nil (no limits) when l is nil. now
// is the clock.
func newLimiters(l *Limits, now func() time.Time) *limiters {
	if l == nil {
		return nil
	}
	loginRule := l.Login
	if loginRule.Burst == 0 {
		loginRule = DefaultLimits.Login
	}
	lockRule := l.Lockout
	if lockRule.Threshold == 0 {
		lockRule = DefaultLimits.Lockout
	}
	return &limiters{
		lockout:   ratelimit.NewLockout(lockRule),
		login:     ratelimit.New(loginRule, limiterIdle),
		ip:        ratelimit.New(l.PerIP, limiterIdle),
		user:      ratelimit.New(l.PerUser, limiterIdle),
		expensive: ratelimit.New(l.Expensive, limiterIdle),
		now:       now,
	}
}

// bodyLimit returns the largest body the request r may have: an import upload
// gets maxUpload, everything else maxBody.
func bodyLimit(r *http.Request) int64 {
	if r.Method == http.MethodPost && r.URL.Path == "/v1/imports" {
		return maxUpload
	}
	return maxBody
}

// expensiveRoute reports whether r is one of the costly requests with their
// own, stricter limit: changing your password (a stolen session must not be
// able to guess the current one quickly), adding a user and resetting a
// password (all hash a password), and the routes that parse or write a whole file: uploading and
// committing an import, undoing one, previewing and importing a share, sharing
// the whole library, and everything under /v1/exports/.
func expensiveRoute(r *http.Request) bool {
	p := r.URL.Path
	switch r.Method {
	case http.MethodPost:
		return p == "/v1/auth/password" || p == "/v1/admin/users" || p == "/v1/imports" || p == "/v1/shares/preview" || p == "/v1/shares/import" ||
			(strings.HasPrefix(p, "/v1/admin/users/") && strings.HasSuffix(p, "/password")) ||
			(strings.HasPrefix(p, "/v1/imports/") && (strings.HasSuffix(p, "/commit") ||
				(strings.HasSuffix(p, "/undo") && !strings.HasSuffix(p, "/edits/undo"))))
	case http.MethodGet:
		return p == "/v1/shares/library" || strings.HasPrefix(p, "/v1/exports/")
	}
	return false
}

// streamingRoute reports whether the response to r can take minutes to write:
// the exports, and a backup's progress events (which set a write deadline per
// event).
func streamingRoute(r *http.Request) bool {
	p := r.URL.Path
	return r.Method == http.MethodGet && (strings.HasPrefix(p, "/v1/exports/") && p != "/v1/exports/status" ||
		strings.HasPrefix(p, "/v1/admin/backups/") && strings.HasSuffix(p, "/events"))
}

// edge returns next wrapped with the checks that run before authentication: it
// sets the connection deadlines for the route, rejects oversized bodies, and
// applies the per-IP limit (so a flood of bad tokens is refused before any is
// verified). It works on a nil l, without the limit.
func (l *limiters) edge(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		setDeadlines(w, r)
		limit := bodyLimit(r)
		if r.ContentLength > limit {
			writeTooLarge(w, r)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, limit)
		if l != nil && !l.allow(w, r, l.ip, clientip.From(r)) {
			return
		}
		next.ServeHTTP(w, r)
	})
}

// perUser returns next wrapped with the per-user limits, which run after
// authentication, keyed by the local user id. A nil l returns next as it is.
func (l *limiters) perUser(next http.Handler) http.Handler {
	if l == nil {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if id, ok := auth.FromContext(r.Context()); ok {
			if !l.allow(w, r, l.user, id.ID) {
				return
			}
			if expensiveRoute(r) && !l.allow(w, r, l.expensive, id.ID) {
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// allow takes a token for key from lim and returns true, or answers r on w
// with 429 and Retry-After in whole seconds and returns false.
func (l *limiters) allow(w http.ResponseWriter, r *http.Request, lim *ratelimit.Limiter, key string) bool {
	ok, wait := lim.Allow(key, l.now())
	if ok {
		return true
	}
	secs := max(1, int(math.Ceil(wait.Seconds())))
	w.Header().Set("Retry-After", strconv.Itoa(secs))
	if r.Method == http.MethodPost && r.URL.Path == "/v1/auth/login" {
		// Only sign-in attempts are logged; other 429s would be noise.
		auth.LogFailure(r, logging.ReasonRateLimited, http.StatusTooManyRequests)
	}
	writeError(w, http.StatusTooManyRequests, api.ErrorErrorCodeRateLimited, "Too many requests. Try again in a moment.")
	return false
}

// setDeadlines sets a write deadline on w for the request r instead of a
// server-wide WriteTimeout, which would cut off SSE and downloads. Streaming
// routes clear both deadlines: the connection may carry a stale one from an
// earlier request, and an expired read deadline would cancel the request's
// context. Errors are ignored: test recorders don't support deadlines.
func setDeadlines(w http.ResponseWriter, r *http.Request) {
	rc := http.NewResponseController(w)
	if streamingRoute(r) {
		_ = rc.SetWriteDeadline(time.Time{})
		_ = rc.SetReadDeadline(time.Time{})
		return
	}
	_ = rc.SetWriteDeadline(time.Now().Add(writeTimeout))
}

// writeTooLarge answers 413 request_too_large on w and closes the connection.
func writeTooLarge(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Connection", "close")
	writeError(w, http.StatusRequestEntityTooLarge, api.ErrorErrorCodeRequestTooLarge, "The request is too large.")
}

// isTooLarge reports whether err means reading the body hit the MaxBytesReader
// cap (a body sent without Content-Length, or one that lied about it).
func isTooLarge(err error) bool {
	var mbe *http.MaxBytesError
	return errors.As(err, &mbe)
}
