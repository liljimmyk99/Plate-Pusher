package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

func TestSupersetsAPI(t *testing.T) {
	a := newTestAPI(t)
	e := newExercise(t, a, tokMember, "Curl", nil)
	var inc api.Variation
	a.jsonCall("POST", "/v1/exercises/"+e.Id+"/variations", tokMember, map[string]string{"name": "Incline", "existing_variation_name": "Standard"}, 201, &inc)
	// member returns the request body of a superset member: 3 straight sets of
	// reps at 25 lb for the variation with id variation.
	member := func(variation string, reps int) map[string]any {
		return map[string]any{"scheme": map[string]any{"variation_id": variation, "style": "straight", "sets": 3, "reps": reps, "target_weight": 2500}}
	}
	var ss api.Superset
	a.jsonCall("POST", "/v1/supersets", tokMember, map[string]any{"name": "Curls", "members": []any{member(e.Variations[0].Id, 12), member(inc.Id, 12)}}, 201, &ss)
	if len(ss.Members) != 2 || ss.Members[1].Variant.ShownVariationName.MustGet() != "Incline" || ss.Members[0].Variant.SupersetId.MustGet() != ss.Id {
		t.Fatalf("superset = %+v", ss)
	}
	wantError(t, a.call("POST", "/v1/supersets", tokMember, jsonOf(t, map[string]any{"members": []any{member(inc.Id, 12)}})), 400, "superset_too_small")
	wantError(t, a.call("POST", "/v1/supersets", tokMember, jsonOf(t, map[string]any{"members": []any{member(inc.Id, 12), member(inc.Id, 12)}})), 400, "superset_duplicate_member")
	// keep returns the request body of a member that keeps the existing variant
	// id.
	keep := func(id string) map[string]any { return map[string]any{"variant_id": id} }
	a.jsonCall("PUT", "/v1/supersets/"+ss.Id+"/members", tokMember, map[string]any{"members": []any{keep(ss.Members[1].Variant.Id), keep(ss.Members[0].Variant.Id)}}, 200, &ss)
	if ss.Members[0].Variant.ShownVariationName.MustGet() != "Incline" {
		t.Fatalf("reorder = %+v", ss.Members)
	}
	a.jsonCall("PATCH", "/v1/supersets/"+ss.Id, tokMember, `{"name":null}`, 200, &ss)
	if !ss.Name.IsNull() {
		t.Fatal("name not cleared")
	}
	var list api.SupersetList
	a.jsonCall("GET", "/v1/supersets", tokMember, nil, 200, &list)
	if len(list.Items) != 1 {
		t.Fatalf("list = %d", len(list.Items))
	}
	wantError(t, a.call("GET", "/v1/supersets/"+ss.Id, tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	a.jsonCall("POST", "/v1/supersets/"+ss.Id+"/archive", tokMember, nil, 200, &ss)
	a.jsonCall("DELETE", "/v1/supersets/"+ss.Id, tokMember, nil, 204, nil)
}
