package http

import (
	"context"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

func toRoutineGroup(g store.RoutineGroup) api.RoutineGroup {
	return api.RoutineGroup{Id: fmtID(g.ID), Name: g.Name, SortOrder: int(g.SortOrder)}
}

func toRoutine(r store.Routine) api.Routine {
	return api.Routine{
		Id: fmtID(r.ID), Name: r.Name, GroupId: nullableOf(fmtIDp(r.GroupID)), SortOrder: int(r.SortOrder),
		Notes: nullableOf(r.Notes), ItemCount: int(r.ItemCount), LastDone: dateOf(r.LastDone),
		CreatedAt: tsOf(r.CreatedAt), UpdatedAt: tsOf(r.UpdatedAt), Suggested: r.Suggested,
	}
}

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

// nullableID reads an optional, nullable id: set reports whether it was sent.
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
