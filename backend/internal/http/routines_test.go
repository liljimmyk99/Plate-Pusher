package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

func TestRoutinesAPI(t *testing.T) {
	a := newTestAPI(t)
	e := newExercise(t, a, tokMember, "Squat", nil)
	var v api.Variant
	a.jsonCall("POST", "/v1/variants", tokMember, map[string]any{"variation_id": e.Variations[0].Id, "style": "straight", "sets": 3, "reps": 5, "target_weight": 13500}, 201, &v)
	var g api.RoutineGroup
	a.jsonCall("POST", "/v1/routine-groups", tokMember, map[string]string{"name": "Legs"}, 201, &g)
	wantError(t, a.call("POST", "/v1/routine-groups", tokMember, `{"name":"legs"}`), 409, "routine_group_exists")

	var r api.RoutineDetail
	a.jsonCall("POST", "/v1/routines", tokMember, map[string]any{"name": "Legs A", "group_id": g.Id, "items": []any{map[string]any{"variant_id": v.Id}}}, 201, &r)
	if r.GroupId.MustGet() != g.Id || len(r.Items) != 1 || r.Items[0].Variant.MustGet().Id != v.Id || !r.Items[0].Superset.IsNull() || r.CreatedAt == nil {
		t.Fatalf("routine = %+v", r)
	}
	var dup api.RoutineDetail
	a.jsonCall("POST", "/v1/routines/"+r.Id+"/duplicate", tokMember, map[string]any{"name": "Legs B", "group_id": nil}, 201, &dup)
	if !dup.GroupId.IsNull() || dup.ItemCount != 1 {
		t.Fatalf("duplicate = %+v", dup)
	}
	a.jsonCall("PATCH", "/v1/routines/"+dup.Id, tokMember, map[string]any{"group_id": g.Id, "notes": "Heavy"}, 200, &dup)
	a.jsonCall("PUT", "/v1/routines/order", tokMember, map[string]any{"group_id": g.Id, "ids": []string{dup.Id, r.Id}}, 204, nil)
	var list api.RoutineList
	a.jsonCall("GET", "/v1/routines", tokMember, nil, 200, &list)
	if len(list.Items) != 2 || list.Items[0].Id != dup.Id || !list.Items[0].Suggested || list.Items[1].Suggested {
		t.Fatalf("list = %+v", list.Items)
	}
	a.jsonCall("PUT", "/v1/routines/"+r.Id+"/items", tokMember, map[string]any{"items": []any{}}, 200, &r)
	wantError(t, a.call("PUT", "/v1/routines/"+r.Id+"/items", tokMember, `{"items":[{}]}`), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("GET", "/v1/routines/"+r.Id, tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	a.jsonCall("DELETE", "/v1/routine-groups/"+g.Id, tokMember, nil, 204, nil)
	a.jsonCall("GET", "/v1/routines/"+r.Id, tokMember, nil, 200, &r)
	if !r.GroupId.IsNull() {
		t.Fatal("routine kept its deleted group")
	}
	a.jsonCall("DELETE", "/v1/routines/"+r.Id, tokMember, nil, 204, nil)
}
