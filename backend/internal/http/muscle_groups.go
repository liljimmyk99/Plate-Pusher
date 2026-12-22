package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// toMuscleGroup returns the muscle group g as the API sends it.
func toMuscleGroup(g store.MuscleGroup) api.MuscleGroup {
	return api.MuscleGroup{
		Id: fmtID(g.ID), Name: g.Name, SortOrder: int(g.SortOrder),
		Deprecated: g.Deprecated, ExerciseCount: int(g.ExerciseCount),
	}
}

// ListMuscleGroups implements GET /v1/muscle-groups: it lists the muscle
// groups, deprecated ones only when asked for. ctx carries the signed-in user
// and req the request. It returns the groups, in order.
func (s *Server) ListMuscleGroups(ctx context.Context, req api.ListMuscleGroupsRequestObject) (api.ListMuscleGroupsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	gs, err := store.ListMuscleGroups(ctx, s.data, uid, req.Params.IncludeDeprecated != nil && *req.Params.IncludeDeprecated)
	if err != nil {
		return nil, err
	}
	out := api.MuscleGroupList{Items: make([]api.MuscleGroup, len(gs))}
	for i, g := range gs {
		out.Items[i] = toMuscleGroup(g)
	}
	return api.ListMuscleGroups200JSONResponse(out), nil
}

// CreateMuscleGroup implements POST /v1/muscle-groups: it adds a muscle group.
// ctx carries the signed-in user and req the request. It returns the group
// (201), 400, or 409 muscle_group_exists.
func (s *Server) CreateMuscleGroup(ctx context.Context, req api.CreateMuscleGroupRequestObject) (api.CreateMuscleGroupResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	g, err := store.CreateMuscleGroup(ctx, s.data, uid, req.Body.Name)
	if err != nil {
		return nil, err
	}
	return api.CreateMuscleGroup201JSONResponse(toMuscleGroup(g)), nil
}

// ReorderMuscleGroups implements PUT /v1/muscle-groups/order: it puts the
// muscle groups in a new order. ctx carries the signed-in user and req the
// request. It returns 204, or 400 for an incomplete list.
func (s *Server) ReorderMuscleGroups(ctx context.Context, req api.ReorderMuscleGroupsRequestObject) (api.ReorderMuscleGroupsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	ids, err := parseIDs("ids", req.Body.Ids)
	if err != nil {
		return nil, err
	}
	if err := store.ReorderMuscleGroups(ctx, s.data, uid, ids); err != nil {
		return nil, err
	}
	return api.ReorderMuscleGroups204Response{}, nil
}

// RenameMuscleGroup implements PATCH /v1/muscle-groups/{id}: it renames a
// muscle group. ctx carries the signed-in user and req the request. It returns
// the updated group, 404, or 409 muscle_group_exists.
func (s *Server) RenameMuscleGroup(ctx context.Context, req api.RenameMuscleGroupRequestObject) (api.RenameMuscleGroupResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	id, err := parseID(req.Id)
	if err != nil {
		return nil, err
	}
	g, err := store.RenameMuscleGroup(ctx, s.data, uid, id, req.Body.Name)
	if err != nil {
		return nil, err
	}
	return api.RenameMuscleGroup200JSONResponse(toMuscleGroup(g)), nil
}

// DeleteMuscleGroup implements DELETE /v1/muscle-groups/{id}: it deletes an
// unused muscle group. ctx carries the signed-in user and req the request. It
// returns 204, 404, or 409 muscle_group_in_use.
func (s *Server) DeleteMuscleGroup(ctx context.Context, req api.DeleteMuscleGroupRequestObject) (api.DeleteMuscleGroupResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	id, err := parseID(req.Id)
	if err != nil {
		return nil, err
	}
	if err := store.DeleteMuscleGroup(ctx, s.data, uid, id); err != nil {
		return nil, err
	}
	return api.DeleteMuscleGroup204Response{}, nil
}

// DeprecateMuscleGroup implements POST /v1/muscle-groups/{id}/deprecate: it
// deprecates a muscle group. ctx carries the signed-in user and req the
// request. It returns the updated group, or 404.
func (s *Server) DeprecateMuscleGroup(ctx context.Context, req api.DeprecateMuscleGroupRequestObject) (api.DeprecateMuscleGroupResponseObject, error) {
	g, err := s.setDeprecated(ctx, req.Id, true)
	if err != nil {
		return nil, err
	}
	return api.DeprecateMuscleGroup200JSONResponse(toMuscleGroup(g)), nil
}

// RestoreMuscleGroup implements POST /v1/muscle-groups/{id}/restore: it
// restores a deprecated muscle group. ctx carries the signed-in user and req
// the request. It returns the updated group, or 404.
func (s *Server) RestoreMuscleGroup(ctx context.Context, req api.RestoreMuscleGroupRequestObject) (api.RestoreMuscleGroupResponseObject, error) {
	g, err := s.setDeprecated(ctx, req.Id, false)
	if err != nil {
		return nil, err
	}
	return api.RestoreMuscleGroup200JSONResponse(toMuscleGroup(g)), nil
}

// setDeprecated deprecates a muscle group, or restores it when deprecated is
// false. ctx carries the signed-in user and rawID is the group's id from the
// path. It returns the updated group, or store.ErrNotFound.
func (s *Server) setDeprecated(ctx context.Context, rawID string, deprecated bool) (store.MuscleGroup, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return store.MuscleGroup{}, err
	}
	id, err := parseID(rawID)
	if err != nil {
		return store.MuscleGroup{}, err
	}
	return store.SetMuscleGroupDeprecated(ctx, s.data, uid, id, deprecated)
}
