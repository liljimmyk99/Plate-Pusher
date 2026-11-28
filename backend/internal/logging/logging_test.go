package logging

import (
	"bytes"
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
