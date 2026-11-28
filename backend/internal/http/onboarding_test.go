package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

func TestOnboardingAPI(t *testing.T) {
	a := newTestAPI(t)
	wantError(t, a.call("POST", "/v1/onboarding", tokMember, `{"split":"nope"}`), 400, api.ErrorErrorCodeInvalidRequest)
	var me api.Me
	a.jsonCall("POST", "/v1/onboarding", tokMember, map[string]any{"split": "push_pull_legs", "weekly_goal": 4}, 200, &me)
	if !me.Onboarded {
		t.Fatal("not onboarded")
	}
	a.jsonCall("GET", "/v1/me", tokMember, nil, 200, &me)
	if !me.Onboarded {
		t.Fatal("me not onboarded")
	}
	var gs api.RoutineGroupList
	a.jsonCall("GET", "/v1/routine-groups", tokMember, nil, 200, &gs)
	if len(gs.Items) != 3 || gs.Items[0].Name != "Push" {
		t.Fatalf("groups = %+v", gs.Items)
	}
	wantError(t, a.call("POST", "/v1/onboarding", tokMember, `{"split":"custom"}`), 409, "already_onboarded")
	// Skip is custom with the default goal: no groups.
	a.jsonCall("POST", "/v1/onboarding", tokAdmin, map[string]any{"split": "custom"}, 200, &me)
	a.jsonCall("GET", "/v1/routine-groups", tokAdmin, nil, 200, &gs)
	if len(gs.Items) != 0 {
		t.Fatalf("custom groups = %+v", gs.Items)
	}
}
