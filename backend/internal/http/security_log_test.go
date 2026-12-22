package http

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"strings"
	"sync"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/logging"
)

type lockedBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

// Write appends p to the buffer under the lock and returns the number of bytes
// written and any error.
func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

// String returns everything written so far, read under the lock.
func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

// captureLogs points slog's default at the redacting JSON logger over a buffer
// for the rest of the test t, and returns that buffer.
func captureLogs(t *testing.T) *lockedBuffer {
	t.Helper()
	b := &lockedBuffer{}
	old := slog.Default()
	slog.SetDefault(logging.New(b, "info"))
	t.Cleanup(func() { slog.SetDefault(old) })
	return b
}

// events returns the logged lines in b whose "event" is ev, decoded. A line that
// isn't JSON fails t.
func events(t *testing.T, b *lockedBuffer, ev string) []map[string]any {
	t.Helper()
	var out []map[string]any
	for _, l := range strings.Split(strings.TrimSpace(b.String()), "\n") {
		if l == "" {
			continue
		}
		var m map[string]any
		if err := json.Unmarshal([]byte(l), &m); err != nil {
			t.Fatalf("log line is not JSON: %q", l)
		}
		if m["event"] == ev {
			out = append(out, m)
		}
	}
	return out
}

func TestRefusalsAreLoggedAsAuthFailures(t *testing.T) {
	logs := captureLogs(t)
	a := newTestAPI(t)
	a.call("GET", "/v1/me", "", "")
	a.call("GET", "/v1/me", "bogus-token", "")
	a.call("GET", "/v1/admin/status", tokMember, "")
	got := events(t, logs, logging.EventAuthFailure)
	if len(got) != 3 {
		t.Fatalf("want 3 auth failures, got %v", got)
	}
	for i, reason := range []string{logging.ReasonMissingToken, logging.ReasonInvalidToken, logging.ReasonAdminRequired} {
		if got[i]["reason"] != reason {
			t.Errorf("line %d reason = %v, want %s", i, got[i]["reason"], reason)
		}
	}
	if strings.Contains(logs.String(), "bogus-token") || strings.Contains(logs.String(), tokMember) {
		t.Errorf("log leaked a token: %s", logs)
	}
}
