package http

import (
	"context"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

func int64p(p *int) *int64 {
	if p == nil {
		return nil
	}
	v := int64(*p)
	return &v
}

func nullableInt(p *int64) nullable.Nullable[int] {
	if p == nil {
		return nullable.NewNullNullable[int]()
	}
	return nullable.NewNullableWithValue(int(*p))
}

func toVariant(v store.Variant) api.Variant {
	steps := make([]api.VariantStep, len(v.Steps))
	for i, s := range v.Steps {
		reps := nullable.NewNullNullable[int]()
		if !s.ToFailure {
			reps.Set(int(s.Reps))
		}
		fail := s.ToFailure
		steps[i] = api.VariantStep{Reps: reps, TargetWeight: s.Weight, ToFailure: &fail}
	}
	used := make([]api.RoutineRef, len(v.UsedBy))
	for i, r := range v.UsedBy {
		used[i] = api.RoutineRef{Id: fmtID(r.ID), Name: r.Name}
	}
	display, shown := nameFields(v.ExerciseName, v.VariationName)
	return api.Variant{
		Id: fmtID(v.ID), ExerciseId: fmtID(v.ExerciseID), ExerciseName: v.ExerciseName,
		Tracking: api.Tracking(v.Tracking), Load: api.Load(v.Load),
		VariationId: fmtID(v.VariationID), DisplayName: display, ShownVariationName: shown,
		SupersetId: nullableOf(fmtIDp(v.SupersetID)), Style: api.Style(v.Style),
		Sets: int(v.Sets), Reps: nullableInt(v.Reps), Steps: steps,
		TargetWeight: nullableOf(v.TargetWeight), TargetSeconds: nullableInt(v.TargetSeconds),
		ToFailure: v.ToFailure, SchemeKey: v.SchemeKey, Archived: v.Archived, UsedBy: used, LastDone: dateOf(v.LastDone),
	}
}

// variantSpecFrom turns a request scheme into the store's spec.
func variantSpecFrom(b api.VariantScheme) (store.VariantSpec, error) {
	ids, err := parseIDs("variation_id", []string{b.VariationId})
	if err != nil {
		return store.VariantSpec{}, err
	}
	spec := store.VariantSpec{VariationID: ids[0], Scheme: domain.Scheme{
		Style: string(b.Style), Sets: int64(b.Sets), Reps: int64p(b.Reps),
		TargetWeight: b.TargetWeight, TargetSeconds: int64p(b.TargetSeconds),
		ToFailure: b.ToFailure != nil && *b.ToFailure,
	}}
	if b.Steps != nil {
		for _, s := range *b.Steps {
			st := domain.Step{Weight: s.TargetWeight, ToFailure: s.ToFailure != nil && *s.ToFailure}
			if s.Reps.IsSpecified() && !s.Reps.IsNull() {
				st.Reps = int64(s.Reps.MustGet())
			}
			spec.Steps = append(spec.Steps, st)
		}
	}
	return spec, nil
}

func (s *Server) ListVariants(ctx context.Context, req api.ListVariantsRequestObject) (api.ListVariantsResponseObject, error) {
	uid, ex, err := userAndID(ctx, req.Params.ExerciseId)
	if err != nil {
		return nil, err
	}
	vs, err := store.ListVariants(ctx, s.data, uid, ex, req.Params.IncludeArchived != nil && *req.Params.IncludeArchived)
	if err != nil {
		return nil, err
	}
	out := api.VariantList{Items: make([]api.Variant, len(vs))}
	for i, v := range vs {
		out.Items[i] = toVariant(v)
	}
	return api.ListVariants200JSONResponse(out), nil
}

func (s *Server) CreateVariant(ctx context.Context, req api.CreateVariantRequestObject) (api.CreateVariantResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	spec, err := variantSpecFrom(api.VariantScheme(*req.Body))
	if err != nil {
		return nil, err
	}
	v, existed, err := store.CreateVariant(ctx, s.data, uid, spec)
	if err != nil {
		return nil, err
	}
	if existed {
		var c api.VariantConflict
		c.Error.Code = "variant_exists"
		c.Error.Message = "This variation already has a variant with this scheme."
		c.Variant = toVariant(v)
		return api.CreateVariant409JSONResponse(c), nil
	}
	return api.CreateVariant201JSONResponse(toVariant(v)), nil
}

func (s *Server) GetVariant(ctx context.Context, req api.GetVariantRequestObject) (api.GetVariantResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	v, err := store.GetVariant(ctx, s.data, uid, id)
	if err != nil {
		return nil, err
	}
	return api.GetVariant200JSONResponse(toVariant(v)), nil
}

func (s *Server) UpdateVariantTarget(ctx context.Context, req api.UpdateVariantTargetRequestObject) (api.UpdateVariantTargetResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	p := store.TargetPatch{Weight: req.Body.TargetWeight, Seconds: int64p(req.Body.TargetSeconds)}
	if req.Body.StepWeights != nil {
		p.StepWeights = *req.Body.StepWeights
	}
	v, err := store.UpdateVariantTarget(ctx, s.data, uid, id, p)
	if err != nil {
		return nil, err
	}
	return api.UpdateVariantTarget200JSONResponse(toVariant(v)), nil
}

func (s *Server) DeleteVariant(ctx context.Context, req api.DeleteVariantRequestObject) (api.DeleteVariantResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if err := store.DeleteVariant(ctx, s.data, uid, id); err != nil {
		return nil, err
	}
	return api.DeleteVariant204Response{}, nil
}

func (s *Server) ArchiveVariant(ctx context.Context, req api.ArchiveVariantRequestObject) (api.ArchiveVariantResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	v, err := store.SetVariantArchived(ctx, s.data, uid, id, true)
	if err != nil {
		return nil, err
	}
	return api.ArchiveVariant200JSONResponse(toVariant(v)), nil
}

func (s *Server) UnarchiveVariant(ctx context.Context, req api.UnarchiveVariantRequestObject) (api.UnarchiveVariantResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	v, err := store.SetVariantArchived(ctx, s.data, uid, id, false)
	if err != nil {
		return nil, err
	}
	return api.UnarchiveVariant200JSONResponse(toVariant(v)), nil
}
