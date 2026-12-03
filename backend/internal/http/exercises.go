package http

import (
	"context"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

func toVariation(v store.Variation) api.Variation {
	out := api.Variation{
		Id: fmtID(v.ID), ExerciseId: fmtID(v.ExerciseID), Name: v.Name,
		SortOrder: int(v.SortOrder), Archived: v.Archived, Notes: nullableOf(v.Notes),
		MuscleGroups: nullable.NewNullNullable[api.VariationMuscleGroups](),
	}
	if v.Groups != nil {
		out.MuscleGroups = nullable.NewNullableWithValue(api.VariationMuscleGroups{
			PrimaryMuscleGroupId: fmtID(v.Groups.Primary), SecondaryMuscleGroupIds: fmtIDs(v.Groups.Secondary),
		})
	}
	return out
}

func groupChoiceFrom(g api.VariationMuscleGroups) (*store.GroupChoice, error) {
	primary, err := parseIDs("muscle_groups.primary_muscle_group_id", []string{g.PrimaryMuscleGroupId})
	if err != nil {
		return nil, err
	}
	secondary, err := parseIDs("muscle_groups.secondary_muscle_group_ids", g.SecondaryMuscleGroupIds)
	if err != nil {
		return nil, err
	}
	return &store.GroupChoice{Primary: primary[0], Secondary: secondary}, nil
}

func toExercise(e store.Exercise) api.Exercise {
	vs := make([]api.Variation, len(e.Variations))
	for i, v := range e.Variations {
		vs[i] = toVariation(v)
	}
	return api.Exercise{
		Id: fmtID(e.ID), Name: e.Name, Tracking: api.Tracking(e.Tracking), Load: api.Load(e.Load),
		Notes: nullableOf(e.Notes), Archived: e.Archived,
		PrimaryMuscleGroupId: fmtID(e.PrimaryGroupID), SecondaryMuscleGroupIds: fmtIDs(e.SecondaryGroupIDs),
		Variations: vs, VariantCount: int(e.VariantCount), LastDone: dateOf(e.LastDone), CreatedAt: tsOf(e.CreatedAt),
	}
}

func (s *Server) ListExercises(ctx context.Context, req api.ListExercisesRequestObject) (api.ListExercisesResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	f := store.ExerciseFilter{IncludeArchived: req.Params.IncludeArchived != nil && *req.Params.IncludeArchived}
	if f.GroupID, err = parseOptID("muscle_group_id", req.Params.MuscleGroupId); err != nil {
		return nil, err
	}
	if req.Params.Q != nil {
		f.Query = *req.Params.Q
	}
	es, err := store.ListExercises(ctx, s.data, uid, f)
	if err != nil {
		return nil, err
	}
	out := api.ExerciseList{Items: make([]api.Exercise, len(es))}
	for i, e := range es {
		out.Items[i] = toExercise(e)
	}
	return api.ListExercises200JSONResponse(out), nil
}

func (s *Server) CreateExercise(ctx context.Context, req api.CreateExerciseRequestObject) (api.CreateExerciseResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	n, err := newExerciseFrom(*req.Body)
	if err != nil {
		return nil, err
	}
	e, err := store.CreateExercise(ctx, s.data, uid, n)
	if err != nil {
		return nil, err
	}
	return api.CreateExercise201JSONResponse(toExercise(e)), nil
}

func newExerciseFrom(b api.ExerciseCreate) (store.NewExercise, error) {
	primary, err := parseIDs("primary_muscle_group_id", []string{b.PrimaryMuscleGroupId})
	if err != nil {
		return store.NewExercise{}, err
	}
	n := store.NewExercise{Name: b.Name, PrimaryGroupID: primary[0], Notes: b.Notes}
	if b.SecondaryMuscleGroupIds != nil {
		if n.SecondaryGroupIDs, err = parseIDs("secondary_muscle_group_ids", *b.SecondaryMuscleGroupIds); err != nil {
			return store.NewExercise{}, err
		}
	}
	if b.Tracking != nil {
		n.Tracking = string(*b.Tracking)
	}
	if b.Load != nil {
		n.Load = string(*b.Load)
	}
	if b.FirstVariationName != nil {
		n.FirstVariationName = *b.FirstVariationName
	}
	return n, nil
}

func (s *Server) GetExercise(ctx context.Context, req api.GetExerciseRequestObject) (api.GetExerciseResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	e, err := store.GetExercise(ctx, s.data, uid, id)
	if err != nil {
		return nil, err
	}
	return api.GetExercise200JSONResponse(toExercise(e)), nil
}

func (s *Server) UpdateExercise(ctx context.Context, req api.UpdateExerciseRequestObject) (api.UpdateExerciseResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	b := req.Body
	p := store.ExercisePatch{Name: b.Name}
	if p.PrimaryGroupID, err = parseOptID("primary_muscle_group_id", b.PrimaryMuscleGroupId); err != nil {
		return nil, err
	}
	if b.SecondaryMuscleGroupIds != nil {
		ids, err := parseIDs("secondary_muscle_group_ids", *b.SecondaryMuscleGroupIds)
		if err != nil {
			return nil, err
		}
		p.SecondaryGroupIDs = &ids
	}
	if b.Tracking != nil {
		t := string(*b.Tracking)
		p.Tracking = &t
	}
	if b.Load != nil {
		l := string(*b.Load)
		p.Load = &l
	}
	if b.Notes.IsSpecified() {
		p.NotesSet = true
		if !b.Notes.IsNull() {
			n := b.Notes.MustGet()
			p.Notes = &n
		}
	}
	e, err := store.UpdateExercise(ctx, s.data, uid, id, p)
	if err != nil {
		return nil, err
	}
	return api.UpdateExercise200JSONResponse(toExercise(e)), nil
}

func (s *Server) DeleteExercise(ctx context.Context, req api.DeleteExerciseRequestObject) (api.DeleteExerciseResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if err := store.DeleteExercise(ctx, s.data, uid, id); err != nil {
		return nil, err
	}
	return api.DeleteExercise204Response{}, nil
}

func (s *Server) ArchiveExercise(ctx context.Context, req api.ArchiveExerciseRequestObject) (api.ArchiveExerciseResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	e, err := store.SetExerciseArchived(ctx, s.data, uid, id, true)
	if err != nil {
		return nil, err
	}
	return api.ArchiveExercise200JSONResponse(toExercise(e)), nil
}

func (s *Server) UnarchiveExercise(ctx context.Context, req api.UnarchiveExerciseRequestObject) (api.UnarchiveExerciseResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	e, err := store.SetExerciseArchived(ctx, s.data, uid, id, false)
	if err != nil {
		return nil, err
	}
	return api.UnarchiveExercise200JSONResponse(toExercise(e)), nil
}

func (s *Server) CreateVariation(ctx context.Context, req api.CreateVariationRequestObject) (api.CreateVariationResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	v, err := store.CreateVariation(ctx, s.data, uid, id, req.Body.Name)
	if err != nil {
		return nil, err
	}
	return api.CreateVariation201JSONResponse(toVariation(v)), nil
}

func (s *Server) ReorderVariations(ctx context.Context, req api.ReorderVariationsRequestObject) (api.ReorderVariationsResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	ids, err := parseIDs("ids", req.Body.Ids)
	if err != nil {
		return nil, err
	}
	if err := store.ReorderVariations(ctx, s.data, uid, id, ids); err != nil {
		return nil, err
	}
	return api.ReorderVariations204Response{}, nil
}

func (s *Server) UpdateVariation(ctx context.Context, req api.UpdateVariationRequestObject) (api.UpdateVariationResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	b := req.Body
	p := store.VariationPatch{Name: b.Name}
	if b.Notes.IsSpecified() {
		p.NotesSet = true
		if !b.Notes.IsNull() {
			n := b.Notes.MustGet()
			p.Notes = &n
		}
	}
	if b.MuscleGroups.IsSpecified() {
		p.GroupsSet = true
		if !b.MuscleGroups.IsNull() {
			if p.Groups, err = groupChoiceFrom(b.MuscleGroups.MustGet()); err != nil {
				return nil, err
			}
		}
	}
	v, err := store.UpdateVariation(ctx, s.data, uid, id, p)
	if err != nil {
		return nil, err
	}
	return api.UpdateVariation200JSONResponse(toVariation(v)), nil
}

func (s *Server) MergeExercises(ctx context.Context, req api.MergeExercisesRequestObject) (api.MergeExercisesResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	b := req.Body
	in := store.MergeInput{Name: b.Name, Notes: b.Notes}
	primary, err := parseIDs("primary_muscle_group_id", []string{b.PrimaryMuscleGroupId})
	if err != nil {
		return nil, err
	}
	in.PrimaryGroupID = primary[0]
	if b.SecondaryMuscleGroupIds != nil {
		if in.SecondaryGroupIDs, err = parseIDs("secondary_muscle_group_ids", *b.SecondaryMuscleGroupIds); err != nil {
			return nil, err
		}
	}
	if in.SourceIDs, err = parseIDs("sources", b.Sources); err != nil {
		return nil, err
	}
	for _, v := range b.Variations {
		ids, err := parseIDs("variations", []string{v.VariationId})
		if err != nil {
			return nil, err
		}
		in.Variations = append(in.Variations, store.MergeVariation{VariationID: ids[0], Name: v.Name})
	}
	e, err := store.MergeExercises(ctx, s.data, uid, in)
	if err != nil {
		return nil, err
	}
	return api.MergeExercises201JSONResponse(toExercise(e)), nil
}

func (s *Server) DeleteVariation(ctx context.Context, req api.DeleteVariationRequestObject) (api.DeleteVariationResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if err := store.DeleteVariation(ctx, s.data, uid, id); err != nil {
		return nil, err
	}
	return api.DeleteVariation204Response{}, nil
}

func (s *Server) ArchiveVariation(ctx context.Context, req api.ArchiveVariationRequestObject) (api.ArchiveVariationResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	v, err := store.SetVariationArchived(ctx, s.data, uid, id, true)
	if err != nil {
		return nil, err
	}
	return api.ArchiveVariation200JSONResponse(toVariation(v)), nil
}

func (s *Server) UnarchiveVariation(ctx context.Context, req api.UnarchiveVariationRequestObject) (api.UnarchiveVariationResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	v, err := store.SetVariationArchived(ctx, s.data, uid, id, false)
	if err != nil {
		return nil, err
	}
	return api.UnarchiveVariation200JSONResponse(toVariation(v)), nil
}

func (s *Server) GetExercisePage(ctx context.Context, req api.GetExercisePageRequestObject) (api.GetExercisePageResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	p, err := store.GetExercisePage(ctx, s.data, uid, id)
	if err != nil {
		return nil, err
	}
	out := api.ExercisePage{Exercise: toExercise(p.Exercise), Variants: make([]api.Variant, len(p.Variants)), Supersets: make([]api.Superset, len(p.Supersets)),
		Overview: toOverview(p.Overview), VariantStats: toVariantStats(p.VariantStats)}
	for i, v := range p.Variants {
		out.Variants[i] = toVariant(v)
	}
	for i, ss := range p.Supersets {
		out.Supersets[i] = toSuperset(ss)
	}
	return api.GetExercisePage200JSONResponse(out), nil
}
