package http

import (
	"encoding/json"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

// newExercise creates an exercise called name in a, in the first muscle group of
// the user of tok, and returns it. extra adds request fields: tracking, load and
// notes go on its first variation, the rest on the exercise. t only marks it as
// a helper.
func newExercise(t *testing.T, a *testAPI, tok, name string, extra map[string]any) api.Exercise {
	t.Helper()
	first := map[string]any{}
	body := map[string]any{"name": name, "muscle_group_ids": []string{firstGroup(t, a, tok)}, "first_variation": first}
	for k, v := range extra {
		if k == "tracking" || k == "load" || k == "notes" {
			first[k] = v
		} else {
			body[k] = v
		}
	}
	var e api.Exercise
	a.jsonCall("POST", "/v1/exercises", tok, body, 201, &e)
	return e
}

func TestVariantsAPI(t *testing.T) {
	a := newTestAPI(t)
	e := newExercise(t, a, tokMember, "Curl", nil)
	std := e.Variations[0].Id
	var v api.Variant
	a.jsonCall("POST", "/v1/variants", tokMember, map[string]any{"variation_id": std, "style": "straight", "sets": 3, "reps": 14, "target_weight": 9500}, 201, &v)
	if v.SchemeKey != "3x14" || v.TargetWeight.MustGet() != 9500 || !v.SupersetId.IsNull() || len(v.Steps) != 0 {
		t.Fatalf("created = %+v", v)
	}
	// Same scheme: 409 variant_exists carrying the existing variant.
	rec := a.call("POST", "/v1/variants", tokMember, jsonOf(t, map[string]any{"variation_id": std, "style": "straight", "sets": 3, "reps": 14, "target_weight": 1}))
	var c api.VariantConflict
	if rec.Code != 409 || json.Unmarshal(rec.Body.Bytes(), &c) != nil || c.Error.Code != "variant_exists" || c.Variant.Id != v.Id {
		t.Fatalf("conflict = %d %s", rec.Code, rec.Body)
	}
	wantError(t, a.call("POST", "/v1/variants", tokMember, jsonOf(t, map[string]any{"variation_id": std, "style": "drop", "sets": 1, "steps": []map[string]any{{"reps": 10, "target_weight": 100}}})), 400, "drop_too_short")
	wantError(t, a.call("POST", "/v1/variants", tokMember, jsonOf(t, map[string]any{"variation_id": std, "style": "straight", "sets": 3, "reps": 5, "target_weight": -1})), 400, "negative_weight")

	var d api.Variant
	a.jsonCall("POST", "/v1/variants", tokMember, map[string]any{"variation_id": std, "style": "drop", "sets": 1,
		"steps": []map[string]any{{"reps": 6, "target_weight": 5000}, {"reps": 8, "target_weight": 6000}}}, 201, &d)
	a.jsonCall("PATCH", "/v1/variants/"+d.Id, tokMember, map[string]any{"step_weights": []int{4000, 3000}}, 200, &d)
	if d.Steps[0].TargetWeight != 4000 || d.Steps[1].Reps.MustGet() != 8 {
		t.Fatalf("drop target = %+v", d.Steps)
	}
	a.jsonCall("PATCH", "/v1/variants/"+v.Id, tokMember, map[string]any{"target_weight": 10000}, 200, &v)
	var list api.VariantList
	a.jsonCall("GET", "/v1/variants?exercise_id="+e.Id, tokMember, nil, 200, &list)
	if len(list.Items) != 2 {
		t.Fatalf("list = %d", len(list.Items))
	}
	wantError(t, a.call("GET", "/v1/variants/"+v.Id, tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	a.jsonCall("POST", "/v1/variants/"+v.Id+"/archive", tokMember, nil, 200, &v)
	a.jsonCall("POST", "/v1/variants/"+v.Id+"/unarchive", tokMember, nil, 200, &v)
	a.jsonCall("DELETE", "/v1/variants/"+v.Id, tokMember, nil, 204, nil)
}
