package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

func TestMuscleGroupsAPI(t *testing.T) {
	a := newTestAPI(t)
	var list api.MuscleGroupList
	a.jsonCall("GET", "/v1/muscle-groups", tokMember, nil, 200, &list)
	if len(list.Items) != 6 || list.Items[0].Name != "Legs" {
		t.Fatalf("seeded = %+v", list.Items)
	}
	var g api.MuscleGroup
	a.jsonCall("POST", "/v1/muscle-groups", tokMember, map[string]string{"name": "Core"}, 201, &g)
	wantError(t, a.call("POST", "/v1/muscle-groups", tokMember, `{"name":"core"}`), 409, "muscle_group_exists")
	wantError(t, a.call("POST", "/v1/muscle-groups", tokMember, `{"name":""}`), 400, api.ErrorErrorCodeInvalidRequest)
	a.jsonCall("POST", "/v1/muscle-groups/"+g.Id+"/deprecate", tokMember, nil, 200, &g)
	if !g.Deprecated {
		t.Fatal("not deprecated")
	}
	a.jsonCall("GET", "/v1/muscle-groups", tokMember, nil, 200, &list)
	if len(list.Items) != 6 {
		t.Fatalf("picker list has %d", len(list.Items))
	}
	a.jsonCall("GET", "/v1/muscle-groups?include_deprecated=true", tokMember, nil, 200, &list)
	if len(list.Items) != 7 {
		t.Fatalf("full list has %d", len(list.Items))
	}
	a.jsonCall("POST", "/v1/muscle-groups/"+g.Id+"/restore", tokMember, nil, 200, &g)
	a.jsonCall("PATCH", "/v1/muscle-groups/"+g.Id, tokMember, map[string]string{"name": "Abs"}, 200, &g)
	if g.Name != "Abs" {
		t.Fatalf("renamed = %s", g.Name)
	}
	ids := []string{g.Id}
	for _, x := range list.Items {
		if x.Id != g.Id {
			ids = append(ids, x.Id)
		}
	}
	a.jsonCall("PUT", "/v1/muscle-groups/order", tokMember, map[string]any{"ids": ids}, 204, nil)
	a.jsonCall("GET", "/v1/muscle-groups", tokMember, nil, 200, &list)
	if list.Items[0].Id != g.Id {
		t.Fatalf("order = %+v", list.Items[0])
	}
	wantError(t, a.call("PUT", "/v1/muscle-groups/order", tokMember, `{"ids":["x"]}`), 400, api.ErrorErrorCodeInvalidRequest)

	// Another user's group is not found; a malformed id too.
	wantError(t, a.call("PATCH", "/v1/muscle-groups/"+g.Id, tokAdmin, `{"name":"Mine"}`), 404, api.ErrorErrorCodeNotFound)
	wantError(t, a.call("DELETE", "/v1/muscle-groups/"+g.Id, tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	wantError(t, a.call("DELETE", "/v1/muscle-groups/abc", tokMember, ""), 404, api.ErrorErrorCodeNotFound)
	a.jsonCall("DELETE", "/v1/muscle-groups/"+g.Id, tokMember, nil, 204, nil)
}
