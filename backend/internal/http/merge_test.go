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
	var curl, hammer api.Exercise
	a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{"name": "Curl", "muscle_group_ids": []string{arms}, "first_variation": map[string]any{}}, 201, &curl)
	a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{"name": "Hammer Curl", "muscle_group_ids": []string{back}, "first_variation": map[string]any{"notes": "Thumbs up"}}, 201, &hammer)

	// body returns the merge request for sources: a new exercise "Curls" on
	// arms, with each source's first variation named after its source.
	body := func(sources ...api.Exercise) map[string]any {
		ids, vs := []string{}, []map[string]string{}
		for _, e := range sources {
			ids = append(ids, e.Id)
			vs = append(vs, map[string]string{"variation_id": e.Variations[0].Id, "name": e.Name})
		}
		return map[string]any{"name": "Curls", "muscle_group_ids": []string{arms}, "sources": ids, "variations": vs}
	}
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

func TestMoveVariationAPI(t *testing.T) {
	a := newTestAPI(t)
	var groups api.MuscleGroupList
	a.jsonCall("GET", "/v1/muscle-groups", tokMember, nil, 200, &groups)
	arms, back := groups.Items[4].Id, groups.Items[2].Id
	// mk creates an exercise called name as the member, in the muscle group with
	// id group and with a first variation of load type load, and returns it as
	// e.
	mk := func(name, group, load string) (e api.Exercise) {
		a.jsonCall("POST", "/v1/exercises", tokMember, map[string]any{"name": name, "muscle_group_ids": []string{group}, "first_variation": map[string]any{"load": load}}, 201, &e)
		return e
	}
	curl, row, dips := mk("Curl", arms, "weighted"), mk("Row", back, "weighted"), mk("Dips", arms, "bodyweight")
	path := "/v1/variations/" + row.Variations[0].Id + "/move"

	wantError(t, a.call("POST", path, tokMember, `{}`), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("POST", path, tokMember, jsonOf(t, map[string]any{"into_id": curl.Variations[0].Id, "exercise_id": curl.Id})), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("POST", path, tokAdmin, jsonOf(t, map[string]any{"into_id": curl.Variations[0].Id})), 404, api.ErrorErrorCodeNotFound)
	wantError(t, a.call("POST", path, tokMember, jsonOf(t, map[string]any{"into_id": dips.Variations[0].Id})), 409, api.ErrorErrorCodeVariationMergeMismatch)

	var e api.Exercise
	a.jsonCall("POST", path, tokMember, map[string]any{"exercise_id": curl.Id, "name": "Row", "existing_variation_name": "Standing", "keep_muscle_groups": true}, 200, &e)
	if e.Id != curl.Id || len(e.Variations) != 2 || e.Variations[1].Id != row.Variations[0].Id || e.Variations[1].ExtraMuscleGroupIds[0] != back {
		t.Fatalf("moved = %+v", e)
	}
	wantError(t, a.call("GET", "/v1/exercises/"+row.Id, tokMember, ""), 404, api.ErrorErrorCodeNotFound)

	a.jsonCall("POST", path, tokMember, map[string]any{"into_id": curl.Variations[0].Id}, 200, &e)
	if len(e.Variations) != 1 || e.Variations[0].Id != curl.Variations[0].Id {
		t.Fatalf("merged = %+v", e)
	}
}
