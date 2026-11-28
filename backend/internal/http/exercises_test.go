package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

// firstGroup returns the id of the user's first muscle group.
func firstGroup(t *testing.T, a *testAPI, tok string) string {
	t.Helper()
	var list api.MuscleGroupList
	a.jsonCall("GET", "/v1/muscle-groups", tok, nil, 200, &list)
	return list.Items[0].Id
}

func TestExercisesAPI(t *testing.T) {
	a := newTestAPI(t)
	g := firstGroup(t, a, tokMember)
	var e api.Exercise
	a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{
		"name": "Squat", "primary_muscle_group_id": g, "load": "weighted", "notes": "Brace",
	}, 201, &e)
	if e.Variations[0].Name != "Standard" || e.Notes.MustGet() != "Brace" || e.LastDone.IsSpecified() && !e.LastDone.IsNull() {
		t.Fatalf("created = %+v", e)
	}
	wantError(t, a.call("POST", "/v1/exercises", tokMember, jsonOf(t, map[string]any{"name": "squat", "primary_muscle_group_id": g})), 409, "exercise_exists")
	wantError(t, a.call("POST", "/v1/exercises", tokMember, jsonOf(t, map[string]any{"name": "X", "primary_muscle_group_id": "nope"})), 400, api.ErrorErrorCodeInvalidRequest)

	// notes: null clears; an omitted field is left alone.
	a.jsonCall("PATCH", "/v1/exercises/"+e.Id, tokMember, `{"notes":null}`, 200, &e)
	if !e.Notes.IsNull() || e.Name != "Squat" {
		t.Fatalf("patched = %+v", e)
	}
	var v api.Variation
	a.jsonCall("POST", "/v1/exercises/"+e.Id+"/variations", tokMember, map[string]string{"name": "Front"}, 201, &v)
	a.jsonCall("PUT", "/v1/exercises/"+e.Id+"/variations/order", tokMember, map[string]any{"ids": []string{v.Id, e.Variations[0].Id}}, 204, nil)
	a.jsonCall("POST", "/v1/variations/"+v.Id+"/archive", tokMember, nil, 200, &v)
	a.jsonCall("POST", "/v1/variations/"+v.Id+"/unarchive", tokMember, nil, 200, &v)
	a.jsonCall("PATCH", "/v1/variations/"+v.Id, tokMember, map[string]string{"name": "Front rack"}, 200, &v)
	a.jsonCall("DELETE", "/v1/variations/"+v.Id, tokMember, nil, 204, nil)
	wantError(t, a.call("DELETE", "/v1/variations/"+e.Variations[0].Id, tokMember, ""), 409, "last_variation")

	var list api.ExerciseList
	a.jsonCall("POST", "/v1/exercises/"+e.Id+"/archive", tokMember, nil, 200, &e)
	a.jsonCall("GET", "/v1/exercises", tokMember, nil, 200, &list)
	if len(list.Items) != 0 {
		t.Fatalf("archived listed: %d", len(list.Items))
	}
	a.jsonCall("GET", "/v1/exercises?include_archived=true&muscle_group_id="+g, tokMember, nil, 200, &list)
	if len(list.Items) != 1 {
		t.Fatalf("with archived: %d", len(list.Items))
	}
	wantError(t, a.call("GET", "/v1/exercises/"+e.Id, tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	a.jsonCall("DELETE", "/v1/exercises/"+e.Id, tokMember, nil, 204, nil)
}
