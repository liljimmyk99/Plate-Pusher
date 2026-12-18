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
	a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{"name": "Curl", "muscle_group_ids": []string{arms}, "first_variation": map[string]any{}}, 201, &curl)
	a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{"name": "Hammer Curl", "muscle_group_ids": []string{back}, "first_variation": map[string]any{"notes": "Thumbs up"}}, 201, &hammer)
	a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{"name": "Plank", "muscle_group_ids": []string{arms}, "first_variation": map[string]any{"tracking": "duration"}}, 201, &plank)

	body := func(sources ...api.Exercise) map[string]any {
		ids, vs := []string{}, []map[string]string{}
		for _, e := range sources {
			ids = append(ids, e.Id)
			vs = append(vs, map[string]string{"variation_id": e.Variations[0].Id, "name": e.Name})
		}
		return map[string]any{"name": "Curls", "muscle_group_ids": []string{arms}, "sources": ids, "variations": vs}
	}
	wantError(t, a.call("POST", "/v1/exercises/merge", tokMember, jsonOf(t, body(curl, plank))), 409, "merge_tracking_mismatch") // shortcut: M7 shim, replaced by #227 (no tracking refusal)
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
	if hv.Name.MustGet() != "Hammer Curl" || hv.Notes.MustGet() != "Thumbs up" || hv.ExtraMuscleGroupIds[0] != back {
		t.Fatalf("hammer variation = %+v", hv)
	}
	if len(merged.Variations[0].ExtraMuscleGroupIds) != 0 {
		t.Fatalf("curl variation should have no extras: %+v", merged.Variations[0])
	}
	wantError(t, a.call("GET", "/v1/exercises/"+curl.Id, tokMember, ""), 404, api.ErrorErrorCodeNotFound)

	// PATCH a variation's notes.
	var v api.Variation
	a.jsonCall("PATCH", "/v1/variations/"+hv.Id, tokMember, map[string]any{"notes": "Neutral grip"}, 200, &v)
	if v.Notes.MustGet() != "Neutral grip" || v.Name.MustGet() != "Hammer Curl" || v.DisplayName != "Curls · Hammer Curl" {
		t.Fatalf("patched = %+v", v)
	}
}
