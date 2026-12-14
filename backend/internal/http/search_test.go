package http

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

func TestSearchAPI(t *testing.T) {
	var logs bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })

	a := newTestAPI(t)
	newExercise(t, a, tokMember, "Qzmarker Squat", nil)
	var res api.SearchResults
	a.jsonCall("GET", "/v1/search?q=qzmarker", tokMember, nil, 200, &res)
	if len(res.Exercises) != 1 || res.Exercises[0].MatchedVariations == nil || res.Routines == nil || res.Workouts == nil {
		t.Fatalf("results = %+v", res)
	}
	a.jsonCall("GET", "/v1/search?q=qzmarker", tokAdmin, nil, 200, &res)
	if len(res.Exercises) != 0 {
		t.Fatalf("another user's results = %+v", res)
	}
	for _, path := range []string{
		"/v1/search", "/v1/search?q=", "/v1/search?q=%20%09", "/v1/search?q=" + strings.Repeat("a", 101),
		"/v1/search?q=a&workouts_offset=-1", "/v1/search?q=a&workouts_offset=x",
	} {
		wantError(t, a.call("GET", path, tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)
	}
	wantError(t, a.call("GET", "/v1/search?q=qzmarker", tokStray, ""), 401, api.ErrorErrorCodeUnauthenticated)
	if strings.Contains(logs.String(), "qzmarker") {
		t.Errorf("logs contain the query:\n%s", logs.String())
	}
}
