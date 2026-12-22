package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

func TestAccountAPI(t *testing.T) {
	a := newTestAPI(t)
	var me api.Me
	a.jsonCall("PATCH", "/v1/me", tokMember, map[string]any{"display_name": "Sam"}, 200, &me)
	a.jsonCall("GET", "/v1/me", tokMember, nil, 200, &me)
	if v, err := me.DisplayName.Get(); err != nil || v != "Sam" {
		t.Fatalf("display name = %q, %v", v, err)
	}
	wantError(t, a.call("DELETE", "/v1/me/data", tokMember, `{"confirm":"delete"}`), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("DELETE", "/v1/me/data", "", `{"confirm":"DELETE"}`), 401, api.ErrorErrorCodeUnauthenticated)
	a.jsonCall("DELETE", "/v1/me/data", tokMember, map[string]any{"confirm": "DELETE"}, 200, &api.DeleteAllDataResult{})
}
