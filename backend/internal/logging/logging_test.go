package logging

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"
)

func TestRedactsSensitiveKeys(t *testing.T) {
	var b bytes.Buffer
	l := New(&b, "info").With("exercise_name", "Generic Curl")
	l.Info("x", "weight", 13500, "reps", 10, "note", "slow", "username", "someone",
		"user_agent", "Mozilla/5.0", "Authorization", "Bearer abc", "password", "hunter2hunter2", "path", "/healthz")
	out := b.String()
	for _, bad := range []string{"13500", "slow", "Bearer", "Generic Curl", "someone", "Mozilla", "hunter2"} {
		if strings.Contains(out, bad) {
			t.Errorf("log leaked %q: %s", bad, out)
		}
	}
	if !strings.Contains(out, "/healthz") {
		t.Errorf("expected safe attr kept: %s", out)
	}
}

// The security-event attributes must survive redaction (a key that happens to
// contain "token" or "name" would be blanked), and their values carry no
// sensitive data of their own.
func TestSecurityEventAttributesAreKept(t *testing.T) {
	var b bytes.Buffer
	New(&b, "info").Warn("auth failure",
		"event", EventAuthFailure, "reason", ReasonInvalidToken, "status", 401,
		"ip", "198.51.100.7", "method", "GET", "path", "/v1/me",
		"user_id", "7", "action", ActionUserAdded, "target_id", "8",
		"token", "secret-token", "note", "private")
	out := b.String()
	for _, want := range []string{`"event":"auth_failure"`, `"reason":"invalid_token"`, `"status":401`,
		`"ip":"198.51.100.7"`, `"method":"GET"`, `"path":"/v1/me"`, `"user_id":"7"`,
		`"action":"user_added"`, `"target_id":"8"`} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %s in %s", want, out)
		}
	}
	for _, bad := range []string{"secret-token", "private"} {
		if strings.Contains(out, bad) {
			t.Errorf("log leaked %q: %s", bad, out)
		}
	}
}

// A group (or a LogValuer that resolves to one) can't hide a sensitive value.
type workoutValue struct{}

// LogValue returns a log group with a weight and a kind, as a workout value
// would.
func (workoutValue) LogValue() slog.Value {
	return slog.GroupValue(slog.Int("weight", 9500), slog.String("kind", "set"))
}

func TestRedactsInsideGroups(t *testing.T) {
	var b bytes.Buffer
	New(&b, "info").WithGroup("req").Info("x",
		slog.Group("body", slog.String("password", "hunter2hunter2"), slog.Group("set", slog.Int("reps", 777))),
		"entry", workoutValue{}, "status", 200)
	out := b.String()
	for _, bad := range []string{"hunter2", "777", "9500"} {
		if strings.Contains(out, bad) {
			t.Errorf("log leaked %q: %s", bad, out)
		}
	}
	for _, want := range []string{`"status":200`, `"kind":"set"`} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %s in %s", want, out)
		}
	}
}

// The http.Server's free-text error lines are logged by kind only.
func TestServerErrorLogDropsText(t *testing.T) {
	var b bytes.Buffer
	l := ServerErrorLog(New(&b, "info"))
	l.Printf("http: panic serving 10.0.0.1:1234: Generic Curl 135 lb secret-token")
	l.Printf("http: TLS handshake error from 10.0.0.1:1234: EOF")
	out := b.String()
	for _, bad := range []string{"Generic Curl", "secret-token", "10.0.0.1"} {
		if strings.Contains(out, bad) {
			t.Errorf("log leaked %q: %s", bad, out)
		}
	}
	for _, want := range []string{`"kind":"panic"`, `"kind":"tls_handshake"`, `"msg":"http server error"`} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %s in %s", want, out)
		}
	}
}
