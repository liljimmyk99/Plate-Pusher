package http

import (
	"context"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// toRoutineGroup returns the routine group g as the API sends it.
func toRoutineGroup(g store.RoutineGroup) api.RoutineGroup {
	return api.RoutineGroup{Id: fmtID(g.ID), Name: g.Name, SortOrder: int(g.SortOrder)}
}

// toRoutine returns the routine r, without items, as the API sends it.
func toRoutine(r store.Routine) api.Routine {
	return api.Routine{
		Id: fmtID(r.ID), Name: r.Name, GroupId: nullableOf(fmtIDp(r.GroupID)), SortOrder: int(r.SortOrder),
		Notes: nullableOf(r.Notes), ItemCount: int(r.ItemCount), LastDone: dateOf(r.LastDone),
		CreatedAt: tsOf(r.CreatedAt), UpdatedAt: tsOf(r.UpdatedAt), Suggested: r.Suggested,
	}
}

// toRoutineDetail returns the routine d with its items as the API sends it.
func toRoutineDetail(d store.RoutineDetail) api.RoutineDetail {
	r := toRoutine(d.Routine)
	items := make([]api.RoutineItem, len(d.Items))
	for i, it := range d.Items {
		items[i] = api.RoutineItem{Id: fmtID(it.ID), Position: int(it.Position),
			Variant: nullable.NewNullNullable[api.Variant](), Superset: nullable.NewNullNullable[api.Superset]()}
		if it.Variant != nil {
			items[i].Variant = nullable.NewNullableWithValue(toVariant(*it.Variant))
		}
		if it.Superset != nil {
			items[i].Superset = nullable.NewNullableWithValue(toSuperset(*it.Superset))
		}
	}
	return api.RoutineDetail{
		Id: r.Id, Name: r.Name, GroupId: r.GroupId, SortOrder: r.SortOrder, Notes: r.Notes, ItemCount: r.ItemCount,
		LastDone: r.LastDone, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt, Suggested: r.Suggested, Items: items,
	}
}

// itemInputs returns in, the items of a request, as the store's, or a 400 for
// a malformed id.
func itemInputs(in []api.RoutineItemInput) ([]store.ItemInput, error) {
	out := make([]store.ItemInput, len(in))
	for i, it := range in {
		var err error
		if out[i].VariantID, err = parseOptID("items", it.VariantId); err != nil {
			return nil, err
		}
		if out[i].SupersetID, err = parseOptID("items", it.SupersetId); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// nullableID returns the row id of n, an optional, nullable id: nil when it is
// null or wasn't sent, and set reports whether it was sent. A malformed id is
// a 400 on field.
func nullableID(field string, n nullable.Nullable[string]) (id *int64, set bool, err error) {
	if !n.IsSpecified() {
		return nil, false, nil
	}
	if n.IsNull() {
		return nil, true, nil
	}
	v := n.MustGet()
	id, err = parseOptID(field, &v)
	return id, true, err
}

// ListRoutineGroups implements GET /v1/routine-groups: it lists the routine
// groups. ctx carries the signed-in user. It returns the groups, in order.
func (s *Server) ListRoutineGroups(ctx context.Context, _ api.ListRoutineGroupsRequestObject) (api.ListRoutineGroupsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	gs, err := store.ListRoutineGroups(ctx, s.data, uid)
	if err != nil {
		return nil, err
	}
	out := api.RoutineGroupList{Items: make([]api.RoutineGroup, len(gs))}
	for i, g := range gs {
		out.Items[i] = toRoutineGroup(g)
	}
	return api.ListRoutineGroups200JSONResponse(out), nil
}

// CreateRoutineGroup implements POST /v1/routine-groups: it adds a routine
// group. ctx carries the signed-in user and req the request. It returns the
// group (201), 400, or 409 routine_group_exists.
func (s *Server) CreateRoutineGroup(ctx context.Context, req api.CreateRoutineGroupRequestObject) (api.CreateRoutineGroupResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	g, err := store.CreateRoutineGroup(ctx, s.data, uid, req.Body.Name)
	if err != nil {
		return nil, err
	}
	return api.CreateRoutineGroup201JSONResponse(toRoutineGroup(g)), nil
}

// ReorderRoutineGroups implements PUT /v1/routine-groups/order: it puts the
// routine groups in a new order. ctx carries the signed-in user and req the
// request. It returns 204, or 400 for an incomplete list.
func (s *Server) ReorderRoutineGroups(ctx context.Context, req api.ReorderRoutineGroupsRequestObject) (api.ReorderRoutineGroupsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	ids, err := parseIDs("ids", req.Body.Ids)
	if err != nil {
		return nil, err
	}
	if err := store.ReorderRoutineGroups(ctx, s.data, uid, ids); err != nil {
		return nil, err
	}
	return api.ReorderRoutineGroups204Response{}, nil
}

// RenameRoutineGroup implements PATCH /v1/routine-groups/{id}: it renames a
// routine group. ctx carries the signed-in user and req the request. It
// returns the updated group, 404, or 409 routine_group_exists.
func (s *Server) RenameRoutineGroup(ctx context.Context, req api.RenameRoutineGroupRequestObject) (api.RenameRoutineGroupResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	g, err := store.RenameRoutineGroup(ctx, s.data, uid, id, req.Body.Name)
	if err != nil {
		return nil, err
	}
	return api.RenameRoutineGroup200JSONResponse(toRoutineGroup(g)), nil
}

// DeleteRoutineGroup implements DELETE /v1/routine-groups/{id}: it deletes a
// routine group; its routines move to No group. ctx carries the signed-in user
// and req the request. It returns 204, or 404.
func (s *Server) DeleteRoutineGroup(ctx context.Context, req api.DeleteRoutineGroupRequestObject) (api.DeleteRoutineGroupResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if err := store.DeleteRoutineGroup(ctx, s.data, uid, id); err != nil {
		return nil, err
	}
	return api.DeleteRoutineGroup204Response{}, nil
}

// ListRoutines implements GET /v1/routines: it lists the routines, without
// their items. ctx carries the signed-in user. It returns the routines, in
// order.
func (s *Server) ListRoutines(ctx context.Context, _ api.ListRoutinesRequestObject) (api.ListRoutinesResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	rs, err := store.ListRoutines(ctx, s.data, uid)
	if err != nil {
		return nil, err
	}
	out := api.RoutineList{Items: make([]api.Routine, len(rs))}
	for i, r := range rs {
		out.Items[i] = toRoutine(r)
	}
	return api.ListRoutines200JSONResponse(out), nil
}

// CreateRoutine implements POST /v1/routines: it adds a routine with items, or
// as a copy of another. ctx carries the signed-in user and req the request. It
// returns the routine (201), or 400.
func (s *Server) CreateRoutine(ctx context.Context, req api.CreateRoutineRequestObject) (api.CreateRoutineResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	b := req.Body
	n := store.NewRoutine{Name: b.Name, Notes: b.Notes}
	if n.GroupID, err = parseOptID("group_id", b.GroupId); err != nil {
		return nil, err
	}
	if n.CopyFrom, err = parseOptID("copy_from", b.CopyFrom); err != nil {
		return nil, err
	}
	if b.Items != nil {
		if n.Items, err = itemInputs(*b.Items); err != nil {
			return nil, err
		}
	}
	d, err := store.CreateRoutine(ctx, s.data, uid, n)
	if err != nil {
		return nil, err
	}
	return api.CreateRoutine201JSONResponse(toRoutineDetail(d)), nil
}

// ReorderRoutines implements PUT /v1/routines/order: it puts the routines of
// one group in a new order. ctx carries the signed-in user and req the
// request. It returns 204, 400 for an incomplete list, or 404 for an unknown
// group.
func (s *Server) ReorderRoutines(ctx context.Context, req api.ReorderRoutinesRequestObject) (api.ReorderRoutinesResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	group, _, err := nullableID("group_id", req.Body.GroupId)
	if err != nil {
		return nil, err
	}
	ids, err := parseIDs("ids", req.Body.Ids)
	if err != nil {
		return nil, err
	}
	if err := store.ReorderRoutines(ctx, s.data, uid, group, ids); err != nil {
		return nil, err
	}
	return api.ReorderRoutines204Response{}, nil
}

// GetRoutine implements GET /v1/routines/{id}: it reads a routine with its
// items. ctx carries the signed-in user and req the request. It returns the
// routine, or 404.
func (s *Server) GetRoutine(ctx context.Context, req api.GetRoutineRequestObject) (api.GetRoutineResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	d, err := store.GetRoutine(ctx, s.data, uid, id)
	if err != nil {
		return nil, err
	}
	return api.GetRoutine200JSONResponse(toRoutineDetail(d)), nil
}

// UpdateRoutine implements PATCH /v1/routines/{id}: it renames a routine,
// edits its notes or moves it to another group. ctx carries the signed-in user
// and req the request. It returns the updated routine, 400, or 404.
func (s *Server) UpdateRoutine(ctx context.Context, req api.UpdateRoutineRequestObject) (api.UpdateRoutineResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	b := req.Body
	p := store.RoutinePatch{Name: b.Name}
	if b.Notes.IsSpecified() {
		p.NotesSet = true
		if !b.Notes.IsNull() {
			n := b.Notes.MustGet()
			p.Notes = &n
		}
	}
	if p.GroupID, p.GroupSet, err = nullableID("group_id", b.GroupId); err != nil {
		return nil, err
	}
	d, err := store.UpdateRoutine(ctx, s.data, uid, id, p)
	if err != nil {
		return nil, err
	}
	return api.UpdateRoutine200JSONResponse(toRoutineDetail(d)), nil
}

// DeleteRoutine implements DELETE /v1/routines/{id}: it deletes a routine; its
// workouts stay. ctx carries the signed-in user and req the request. It
// returns 204, or 404.
func (s *Server) DeleteRoutine(ctx context.Context, req api.DeleteRoutineRequestObject) (api.DeleteRoutineResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if err := store.DeleteRoutine(ctx, s.data, uid, id); err != nil {
		return nil, err
	}
	return api.DeleteRoutine204Response{}, nil
}

// ReplaceRoutineItems implements PUT /v1/routines/{id}/items: it replaces a
// routine's items. ctx carries the signed-in user and req the request. It
// returns the updated routine, 400, or 404.
func (s *Server) ReplaceRoutineItems(ctx context.Context, req api.ReplaceRoutineItemsRequestObject) (api.ReplaceRoutineItemsResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	items, err := itemInputs(req.Body.Items)
	if err != nil {
		return nil, err
	}
	d, err := store.ReplaceRoutineItems(ctx, s.data, uid, id, items)
	if err != nil {
		return nil, err
	}
	return api.ReplaceRoutineItems200JSONResponse(toRoutineDetail(d)), nil
}

// DuplicateRoutine implements POST /v1/routines/{id}/duplicate: it copies a
// routine under a new name. ctx carries the signed-in user and req the
// request. It returns the new routine (201), 400, or 404.
func (s *Server) DuplicateRoutine(ctx context.Context, req api.DuplicateRoutineRequestObject) (api.DuplicateRoutineResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	group, set, err := nullableID("group_id", req.Body.GroupId)
	if err != nil {
		return nil, err
	}
	d, err := store.DuplicateRoutine(ctx, s.data, uid, id, req.Body.Name, set, group)
	if err != nil {
		return nil, err
	}
	return api.DuplicateRoutine201JSONResponse(toRoutineDetail(d)), nil
}
