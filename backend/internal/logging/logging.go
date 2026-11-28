// Package logging builds the structured logger. Passwords, tokens and workout
// contents (weights, reps, exercise names, notes) must never be logged; a
// redacting handler drops any attribute with a sensitive key as a safety net.
package logging

import (
	"context"
	"io"
	"log/slog"
	"strings"
)

var sensitive = []string{"token", "authorization", "cookie", "password", "secret", "username", "user_agent", "weight", "reps", "note", "exercise", "alias", "name"}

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

func (h redactHandler) Handle(ctx context.Context, r slog.Record) error {
	nr := slog.NewRecord(r.Time, r.Level, r.Message, r.PC)
	r.Attrs(func(a slog.Attr) bool {
		nr.AddAttrs(redact(a))
		return true
	})
	return h.Handler.Handle(ctx, nr)
}

func (h redactHandler) WithAttrs(as []slog.Attr) slog.Handler {
	out := make([]slog.Attr, len(as))
	for i, a := range as {
		out[i] = redact(a)
	}
	return redactHandler{h.Handler.WithAttrs(out)}
}

func (h redactHandler) WithGroup(n string) slog.Handler { return redactHandler{h.Handler.WithGroup(n)} }

func redact(a slog.Attr) slog.Attr {
	if isSensitive(a.Key) {
		return slog.String(a.Key, "[redacted]")
	}
	return a
}

// New returns a JSON logger at the given level (debug|info|warn|error).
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
)
