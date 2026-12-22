package http

import (
	"context"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// int64p returns p as a pointer to int64, nil when it is nil.
func int64p(p *int) *int64 {
	if p == nil {
		return nil
	}
	v := int64(*p)
	return &v
}

// nullableInt returns p as an int response field that is always present: the
// value, or JSON null.
func nullableInt(p *int64) nullable.Nullable[int] {
	if p == nil {
		return nullable.NewNullNullable[int]()
	}
	return nullable.NewNullableWithValue(int(*p))
}

// toVariant returns the variant v as the API sends it.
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
	return api.Variant{
		Id: fmtID(v.ID), ExerciseId: fmtID(v.ExerciseID), ExerciseName: v.ExerciseName,
		Tracking: api.Tracking(v.Tracking), Load: api.Load(v.Load),
		VariationId: fmtID(v.VariationID), DisplayName: v.DisplayName, ShownVariationName: nullableOf(v.ShownName),
		SupersetId: nullableOf(fmtIDp(v.SupersetID)), Style: api.Style(v.Style),
		Sets: int(v.Sets), Reps: nullableInt(v.Reps), Steps: steps,
		TargetWeight: nullableOf(v.TargetWeight), TargetSeconds: nullableInt(v.TargetSeconds),
		ToFailure: v.ToFailure, SchemeKey: v.SchemeKey, Archived: v.Archived, UsedBy: used, LastDone: dateOf(v.LastDone),
	}
}

// variantSpecFrom returns the request scheme b as the store's spec, or a 400
// for a malformed variation id.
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

// ListVariants implements GET /v1/variants: it lists an exercise's variants,
// archived ones only when asked for. ctx carries the signed-in user and req
// the request. It returns the variants, or 404.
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

// CreateVariant implements POST /v1/variants: it adds an isolated variant. ctx
// carries the signed-in user and req the request. It returns the variant
// (201), 400, or 409 variant_exists with the variant that has this scheme.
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

// GetVariant implements GET /v1/variants/{id}: it reads a variant. ctx carries
// the signed-in user and req the request. It returns the variant, or 404.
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

// UpdateVariantTarget implements PATCH /v1/variants/{id}: it changes a
// variant's target load. ctx carries the signed-in user and req the request.
// It returns the updated variant, 400, or 404.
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

// DeleteVariant implements DELETE /v1/variants/{id}: it deletes an unused
// variant. ctx carries the signed-in user and req the request. It returns 204,
// 404, or 409 variant_has_history or variant_in_use.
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

// ArchiveVariant implements POST /v1/variants/{id}/archive: it archives a
// variant. ctx carries the signed-in user and req the request. It returns the
// updated variant, or 404.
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

// UnarchiveVariant implements POST /v1/variants/{id}/unarchive: it unarchives
// a variant. ctx carries the signed-in user and req the request. It returns
// the updated variant, or 404.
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
