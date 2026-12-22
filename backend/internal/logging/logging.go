// Package logging builds the structured logger. Passwords, tokens and workout
// contents (weights, reps, exercise names, notes) must never be logged; a
// redacting handler drops any attribute with a sensitive key as a safety net.
package logging

import (
	"context"
	"io"
	"log"
	"log/slog"
	"strings"
)

var sensitive = []string{"token", "authorization", "cookie", "password", "secret", "username", "user_agent", "weight", "reps", "note", "exercise", "alias", "name"}

// isSensitive reports whether an attribute's key contains one of the sensitive
// words, ignoring case.
func isSensitive(key string) bool {
	k := strings.ToLower(key)
	for _, s := range sensitive {
		if strings.Contains(k, s) {
			return true
		}
	}
	return false
}

type redactHandler struct{ slog.Handler }

// Handle writes the record r with its sensitive attributes blanked. ctx is
// passed on; it returns the wrapped handler's error.
func (h redactHandler) Handle(ctx context.Context, r slog.Record) error {
	nr := slog.NewRecord(r.Time, r.Level, r.Message, r.PC)
	r.Attrs(func(a slog.Attr) bool {
		nr.AddAttrs(redact(a))
		return true
	})
	return h.Handler.Handle(ctx, nr)
}

// WithAttrs returns a handler that adds the attributes as to every line,
// blanked where sensitive.
func (h redactHandler) WithAttrs(as []slog.Attr) slog.Handler {
	out := make([]slog.Attr, len(as))
	for i, a := range as {
		out[i] = redact(a)
	}
	return redactHandler{h.Handler.WithAttrs(out)}
}

// WithGroup returns a redacting handler that puts later attributes in the
// group n.
func (h redactHandler) WithGroup(n string) slog.Handler { return redactHandler{h.Handler.WithGroup(n)} }

// redact returns a, blanked if its key is sensitive. It looks inside groups
// (slog.Group and LogValuers that resolve to one) so nesting can't hide a
// value.
func redact(a slog.Attr) slog.Attr {
	if isSensitive(a.Key) {
		return slog.String(a.Key, "[redacted]")
	}
	v := a.Value.Resolve()
	if v.Kind() != slog.KindGroup {
		return slog.Attr{Key: a.Key, Value: v}
	}
	in := v.Group()
	out := make([]slog.Attr, len(in))
	for i, g := range in {
		out[i] = redact(g)
	}
	return slog.Attr{Key: a.Key, Value: slog.GroupValue(out...)}
}

// ServerErrorLog returns the http.Server's ErrorLog, writing to l. The
// standard library writes free text there (a panic's value, a client's TLS
// error), which no key-based redaction can check, so the text is dropped: each
// line is logged as "http server error" with only its kind.
func ServerErrorLog(l *slog.Logger) *log.Logger {
	return log.New(serverErrorWriter{l}, "", 0)
}

type serverErrorWriter struct{ l *slog.Logger }

// Write logs the kind of the error line p and drops its text. It returns
// len(p) and never an error.
func (w serverErrorWriter) Write(p []byte) (int, error) {
	kind := "other"
	switch s := string(p); {
	case strings.Contains(s, "panic serving"):
		kind = "panic"
	case strings.Contains(s, "TLS handshake"):
		kind = "tls_handshake"
	case strings.Contains(s, "Accept error"):
		kind = "accept"
	case strings.Contains(s, "superfluous response.WriteHeader"):
		kind = "superfluous_write_header"
	}
	w.l.Warn("http server error", "kind", kind)
	return len(p), nil
}

// New returns a redacting JSON logger that writes to w at the given level
// (debug|info|warn|error; anything else means info).
func New(w io.Writer, level string) *slog.Logger {
	var l slog.Level
	_ = l.UnmarshalText([]byte(level))
	return slog.New(redactHandler{slog.NewJSONHandler(w, &slog.HandlerOptions{Level: l})})
}

// Security events (AGENTS.md section 8, docs/security.md). Each is one log
// line whose "event" attribute is one of these, so the alert check and anyone
// reading the logs can find them. They carry who, where and why, never a
// token, a query string or any workout data.
const (
	// EventAuthFailure is a refused request: a missing, invalid or revoked
	// token, an expired session, a failed sign-in, or a member on an admin
	// route. Attributes: reason, status, ip, method, path, and user_id when known.
	EventAuthFailure = "auth_failure"
	// EventAdminAction is something an admin did. Attributes: action,
	// user_id and the target's id.
	EventAdminAction = "admin_action"
	// EventAccountAction is a user acting on their own account.
	EventAccountAction = "account_action"
)

// Reasons for EventAuthFailure.
const (
	ReasonMissingToken   = "missing_token"
	ReasonInvalidToken   = "invalid_token" // unknown or revoked session token
	ReasonSessionExpired = "session_expired"
	ReasonAdminRequired  = "admin_required"
	// ReasonInvalidCredentials is a failed sign-in or a wrong current
	// password. Never logged with the username or password.
	ReasonInvalidCredentials = "invalid_credentials"
	// ReasonRateLimited is a sign-in refused by the per-IP or per-username
	// limit or the lock-out. Never logged with the username.
	ReasonRateLimited = "rate_limited"
	// ReasonPasswordChangeRequired is a request refused because the user must
	// choose a new password first.
	ReasonPasswordChangeRequired = "password_change_required"
)

// Actions for EventAdminAction.
const (
	ActionUserAdded     = "user_added"
	ActionPasswordReset = "password_reset"
	ActionBackupStarted = "backup_started"
	ActionDeleteAllData = "delete_all_data"
)
