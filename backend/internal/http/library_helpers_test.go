package http

import (
	"encoding/json"
	"testing"
)

// jsonCall sends body (marshalled unless it is a string; nil sends none) to path
// with method, and token as the bearer. It decodes the answer into out (nil
// skips decoding). Any status other than wantStatus fails the test.
func (a *testAPI) jsonCall(method, path, token string, body any, wantStatus int, out any) {
	a.t.Helper()
	var s string
	switch b := body.(type) {
	case nil:
	case string:
		s = b
	default:
		raw, err := json.Marshal(b)
		if err != nil {
			a.t.Fatal(err)
		}
		s = string(raw)
	}
	rec := a.call(method, path, token, s)
	if rec.Code != wantStatus {
		a.t.Fatalf("%s %s = %d, want %d: %s", method, path, rec.Code, wantStatus, rec.Body)
	}
	if out != nil {
		if err := json.Unmarshal(rec.Body.Bytes(), out); err != nil {
			a.t.Fatal(err)
		}
	}
}

// jsonOf returns v as JSON text. A value that can't be encoded fails t.
func jsonOf(t *testing.T, v any) string {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}
