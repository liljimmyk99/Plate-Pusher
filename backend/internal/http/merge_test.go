package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

func TestMergeExercisesAPI(t *testing.T) {
	a := newTestAPI(t)
	var groups api.MuscleGroupList
	a.jsonCall("GET", "/v1/muscle-groups", tokMember, nil, 200, &groups)
	arms, back := groups.Items[4].Id, groups.Items[2].Id
	var curl, hammer, plank api.Exercise
	a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{"name": "Curl", "primary_muscle_group_id": arms}, 201, &curl)
	a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{"name": "Hammer Curl", "primary_muscle_group_id": back, "notes": "Thumbs up"}, 201, &hammer)
	a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{"name": "Plank", "primary_muscle_group_id": arms, "tracking": "duration"}, 201, &plank)

	body := func(sources ...api.Exercise) map[string]any {
		ids, vs := []string{}, []map[string]string{}
		for _, e := range sources {
			ids = append(ids, e.Id)
			vs = append(vs, map[string]string{"variation_id": e.Variations[0].Id, "name": e.Name})
		}
		return map[string]any{"name": "Curls", "primary_muscle_group_id": arms, "sources": ids, "variations": vs}
	}
	wantError(t, a.call("POST", "/v1/exercises/merge", tokMember, jsonOf(t, body(curl, plank))), 409, api.ErrorErrorCodeMergeTrackingMismatch)
	wantError(t, a.call("POST", "/v1/exercises/merge", tokAdmin, jsonOf(t, body(curl, hammer))), 404, api.ErrorErrorCodeNotFound)
	bad := body(curl, hammer)
	bad["variations"] = bad["variations"].([]map[string]string)[:1]
	wantError(t, a.call("POST", "/v1/exercises/merge", tokMember, jsonOf(t, bad)), 400, api.ErrorErrorCodeMergeSources)

	var merged api.Exercise
	a.jsonCall("POST", "/v1/exercises/merge", tokMember, body(curl, hammer), 201, &merged)
	if merged.Name != "Curls" || len(merged.Variations) != 2 || merged.Variations[1].Id != hammer.Variations[0].Id {
		t.Fatalf("merged = %+v", merged)
	}
	hv := merged.Variations[1]
	if hv.Name != "Hammer Curl" || hv.Notes.MustGet() != "Thumbs up" || hv.MuscleGroups.MustGet().PrimaryMuscleGroupId != back {
		t.Fatalf("hammer variation = %+v", hv)
	}
	if !merged.Variations[0].MuscleGroups.IsNull() {
		t.Fatalf("curl variation should inherit: %+v", merged.Variations[0])
	}
	wantError(t, a.call("GET", "/v1/exercises/"+curl.Id, tokMember, ""), 404, api.ErrorErrorCodeNotFound)

	// PATCH a variation: notes and groups, then null to inherit again.
	var v api.Variation
	a.jsonCall("PATCH", "/v1/variations/"+hv.Id, tokMember, map[string]any{
		"notes": "Neutral grip", "muscle_groups": map[string]any{"primary_muscle_group_id": arms, "secondary_muscle_group_ids": []string{back}},
	}, 200, &v)
	if v.Notes.MustGet() != "Neutral grip" || v.MuscleGroups.MustGet().SecondaryMuscleGroupIds[0] != back || v.Name != "Hammer Curl" {
		t.Fatalf("patched = %+v", v)
	}
	a.jsonCall("PATCH", "/v1/variations/"+hv.Id, tokMember, `{"muscle_groups":null}`, 200, &v)
	if !v.MuscleGroups.IsNull() || v.Notes.MustGet() != "Neutral grip" {
		t.Fatalf("inherit = %+v", v)
	}
}
