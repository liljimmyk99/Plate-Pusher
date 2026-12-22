package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

// firstGroup returns the id of the first muscle group in a of the user signed in
// with tok. t only marks it as a helper.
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
		"name": "Squat", "muscle_group_ids": []string{g}, "first_variation": map[string]any{"load": "weighted", "notes": "Brace"},
	}, 201, &e)
	if !e.Variations[0].ShownVariationName.IsNull() || e.Variations[0].DisplayName != "Squat" || e.Variations[0].Notes.MustGet() != "Brace" || e.LastDone.IsSpecified() && !e.LastDone.IsNull() {
		t.Fatalf("created = %+v", e)
	}
	wantError(t, a.call("POST", "/v1/exercises", tokMember, jsonOf(t, map[string]any{"name": "squat", "muscle_group_ids": []string{g}, "first_variation": map[string]any{}})), 409, "exercise_exists")
	wantError(t, a.call("POST", "/v1/exercises", tokMember, jsonOf(t, map[string]any{"name": "X", "muscle_group_ids": []string{"nope"}, "first_variation": map[string]any{}})), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("POST", "/v1/exercises", tokMember, jsonOf(t, map[string]any{"name": "X", "muscle_group_ids": []string{}, "first_variation": map[string]any{}})), 400, api.ErrorErrorCodeMuscleGroupsRequired)

	// An omitted field is left alone.
	a.jsonCall("PATCH", "/v1/exercises/"+e.Id, tokMember, map[string]any{"muscle_group_ids": []string{g}}, 200, &e)
	if e.MuscleGroupIds[0] != g || e.Name != "Squat" {
		t.Fatalf("patched = %+v", e)
	}
	var v api.Variation
	vurl := "/v1/exercises/" + e.Id + "/variations"
	wantError(t, a.call("POST", vurl, tokMember, jsonOf(t, map[string]string{"name": "Front"})), 400, api.ErrorErrorCodeVariationNameRequired)
	a.jsonCall("POST", vurl, tokMember, map[string]any{"name": "Front", "existing_variation_name": "Back", "load": "bodyweight",
		"extra_muscle_group_ids": []string{g}}, 201, &v)
	if v.DisplayName != "Squat · Front" || v.ShownVariationName.MustGet() != "Front" || v.Load != api.LoadBodyweight || len(v.ExtraMuscleGroupIds) != 0 {
		t.Fatalf("second variation = %+v", v)
	}
	var first api.Variation
	wantError(t, a.call("PATCH", "/v1/variations/"+e.Variations[0].Id, tokMember, `{"name": null}`), 400, api.ErrorErrorCodeVariationNameRequired)
	a.jsonCall("PATCH", "/v1/variations/"+e.Variations[0].Id, tokMember, map[string]any{"tracking": "duration", "notes": nil}, 200, &first)
	if first.DisplayName != "Squat · Back" || first.Tracking != api.TrackingDuration || !first.Notes.IsNull() {
		t.Fatalf("first variation = %+v", first)
	}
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

// Search text is a bound parameter: quotes and SQL fragments only ever match
// names (docs/security.md, Exposure audit).
func TestExerciseSearchTakesQuotesLiterally(t *testing.T) {
	a := newTestAPI(t)
	g := firstGroup(t, a, tokMember)
	a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{"name": "Farmer's Walk", "muscle_group_ids": []string{g}, "first_variation": map[string]any{}}, 201, nil)
	a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{"name": "Squat", "muscle_group_ids": []string{g}, "first_variation": map[string]any{}}, 201, nil)
	for q, want := range map[string]int{
		"%27":                          1, // '
		"Farmer%27s":                   1,
		"%27%20OR%201%3D1%20--":        0, // ' OR 1=1 --
		"%22":                          0, // "
		"x%27)%20OR%20(%271%27%3D%271": 0, // x') OR ('1'='1
		"%25":                          0, // %
	} {
		var list api.ExerciseList
		a.jsonCall("GET", "/v1/exercises?q="+q, tokMember, nil, 200, &list)
		if len(list.Items) != want {
			t.Fatalf("q=%s: %d results, want %d", q, len(list.Items), want)
		}
	}
}
