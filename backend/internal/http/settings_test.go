package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

func TestSettingsAPI(t *testing.T) {
	a := newTestAPI(t)
	var st api.Settings
	a.jsonCall("GET", "/v1/settings", tokMember, nil, 200, &st)
	if st.WeeklyGoal != 3 {
		t.Fatalf("default goal = %d", st.WeeklyGoal)
	}
	a.jsonCall("PATCH", "/v1/settings", tokMember, map[string]int{"weekly_goal": 5}, 200, &st)
	a.jsonCall("GET", "/v1/settings", tokMember, nil, 200, &st)
	if st.WeeklyGoal != 5 {
		t.Fatalf("goal = %d", st.WeeklyGoal)
	}
	wantError(t, a.call("PATCH", "/v1/settings", tokMember, `{"weekly_goal":8}`), 400, api.ErrorErrorCodeInvalidRequest)
	// The admin's goal is untouched.
	a.jsonCall("GET", "/v1/settings", tokAdmin, nil, 200, &st)
	if st.WeeklyGoal != 3 {
		t.Fatalf("admin goal = %d", st.WeeklyGoal)
	}
}

func TestSessionsAPI(t *testing.T) {
	a := newTestAPI(t)
	phone := login(t, a, "member", testPassword).Token
	laptop := login(t, a, "member", testPassword).Token
	var list api.SessionList
	a.jsonCall("GET", "/v1/sessions", phone, nil, 200, &list)
	if len(list.Items) != 3 {
		t.Fatalf("sessions = %d", len(list.Items))
	}
	var current, other string
	for _, s := range list.Items {
		if s.Current {
			current = s.Id
		} else if other == "" {
			other = s.Id
		}
	}
	if current == "" {
		t.Fatal("no current session")
	}
	// Another user's session can't be revoked; your own can.
	var admins api.SessionList
	a.jsonCall("GET", "/v1/sessions", tokAdmin, nil, 200, &admins)
	wantError(t, a.call("DELETE", "/v1/sessions/"+admins.Items[0].Id, phone, ""), 404, api.ErrorErrorCodeNotFound)
	a.jsonCall("DELETE", "/v1/sessions/"+other, phone, nil, 204, nil)
	a.jsonCall("GET", "/v1/sessions", phone, nil, 200, &list)
	if len(list.Items) != 2 {
		t.Fatalf("after revoke = %d", len(list.Items))
	}
	// Sign out everywhere else keeps the caller.
	a.jsonCall("POST", "/v1/sessions/revoke-others", phone, nil, 204, nil)
	a.jsonCall("GET", "/v1/sessions", phone, nil, 200, &list)
	if len(list.Items) != 1 || !list.Items[0].Current {
		t.Fatalf("after revoke-others = %+v", list.Items)
	}
	wantError(t, a.call("GET", "/v1/me", laptop, ""), 401, api.ErrorErrorCodeUnauthenticated)
	if rec := a.call("GET", "/v1/me", tokAdmin, ""); rec.Code != 200 {
		t.Fatalf("admin signed out: %d", rec.Code)
	}
}
