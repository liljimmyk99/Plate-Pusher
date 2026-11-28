package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

func toSuperset(s store.Superset) api.Superset {
	members := make([]api.SupersetMember, len(s.Members))
	for i, m := range s.Members {
		members[i] = api.SupersetMember{Position: int(m.Position), Variant: toVariant(m.Variant)}
	}
	used := make([]api.RoutineRef, len(s.UsedBy))
	for i, r := range s.UsedBy {
		used[i] = api.RoutineRef{Id: fmtID(r.ID), Name: r.Name}
	}
	return api.Superset{
		Id: fmtID(s.ID), Name: nullableOf(s.Name), Archived: s.Archived,
		Members: members, UsedBy: used, CreatedAt: tsOf(s.CreatedAt),
	}
}

func memberInputs(in []api.SupersetMemberInput) ([]store.MemberInput, error) {
	out := make([]store.MemberInput, len(in))
	for i, m := range in {
		id, err := parseOptID("members", m.VariantId)
		if err != nil {
			return nil, err
		}
		out[i].VariantID = id
		if m.Scheme != nil {
			spec, err := variantSpecFrom(*m.Scheme)
			if err != nil {
				return nil, err
			}
			out[i].Spec = &spec
		}
	}
	return out, nil
}

func (s *Server) ListSupersets(ctx context.Context, req api.ListSupersetsRequestObject) (api.ListSupersetsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	ss, err := store.ListSupersets(ctx, s.data, uid, req.Params.IncludeArchived != nil && *req.Params.IncludeArchived)
	if err != nil {
		return nil, err
	}
	out := api.SupersetList{Items: make([]api.Superset, len(ss))}
	for i, x := range ss {
		out.Items[i] = toSuperset(x)
	}
	return api.ListSupersets200JSONResponse(out), nil
}

func (s *Server) CreateSuperset(ctx context.Context, req api.CreateSupersetRequestObject) (api.CreateSupersetResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	members, err := memberInputs(req.Body.Members)
	if err != nil {
		return nil, err
	}
	ss, err := store.CreateSuperset(ctx, s.data, uid, req.Body.Name, members)
	if err != nil {
		return nil, err
	}
	return api.CreateSuperset201JSONResponse(toSuperset(ss)), nil
}

func (s *Server) GetSuperset(ctx context.Context, req api.GetSupersetRequestObject) (api.GetSupersetResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	ss, err := store.GetSuperset(ctx, s.data, uid, id)
	if err != nil {
		return nil, err
	}
	return api.GetSuperset200JSONResponse(toSuperset(ss)), nil
}

func (s *Server) RenameSuperset(ctx context.Context, req api.RenameSupersetRequestObject) (api.RenameSupersetResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	var name *string
	if !req.Body.Name.IsNull() && req.Body.Name.IsSpecified() {
		n := req.Body.Name.MustGet()
		name = &n
	}
	ss, err := store.RenameSuperset(ctx, s.data, uid, id, name)
	if err != nil {
		return nil, err
	}
	return api.RenameSuperset200JSONResponse(toSuperset(ss)), nil
}

func (s *Server) DeleteSuperset(ctx context.Context, req api.DeleteSupersetRequestObject) (api.DeleteSupersetResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if err := store.DeleteSuperset(ctx, s.data, uid, id); err != nil {
		return nil, err
	}
	return api.DeleteSuperset204Response{}, nil
}

func (s *Server) ReplaceSupersetMembers(ctx context.Context, req api.ReplaceSupersetMembersRequestObject) (api.ReplaceSupersetMembersResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	members, err := memberInputs(req.Body.Members)
	if err != nil {
		return nil, err
	}
	ss, err := store.ReplaceSupersetMembers(ctx, s.data, uid, id, members)
	if err != nil {
		return nil, err
	}
	return api.ReplaceSupersetMembers200JSONResponse(toSuperset(ss)), nil
}

func (s *Server) ArchiveSuperset(ctx context.Context, req api.ArchiveSupersetRequestObject) (api.ArchiveSupersetResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	ss, err := store.SetSupersetArchived(ctx, s.data, uid, id, true)
	if err != nil {
		return nil, err
	}
	return api.ArchiveSuperset200JSONResponse(toSuperset(ss)), nil
}

func (s *Server) UnarchiveSuperset(ctx context.Context, req api.UnarchiveSupersetRequestObject) (api.UnarchiveSupersetResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	ss, err := store.SetSupersetArchived(ctx, s.data, uid, id, false)
	if err != nil {
		return nil, err
	}
	return api.UnarchiveSuperset200JSONResponse(toSuperset(ss)), nil
}
