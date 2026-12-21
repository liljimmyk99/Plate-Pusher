package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

func toVariation(v store.Variation) api.Variation {
	return api.Variation{
		Id: fmtID(v.ID), ExerciseId: fmtID(v.ExerciseID), Name: nullableOf(v.Name),
		DisplayName: v.DisplayName, ExerciseName: v.ExerciseName, ShownVariationName: nullableOf(v.ShownName),
		SortOrder: int(v.SortOrder), Archived: v.Archived, Tracking: api.Tracking(v.Tracking), Load: api.Load(v.Load),
		Notes: nullableOf(v.Notes), ExtraMuscleGroupIds: fmtIDs(v.ExtraGroupIDs), EffectiveMuscleGroupIds: fmtIDs(v.EffectiveGroupIDs),
	}
}

// optIDs parses an optional list of ids (nil stays nil).
func optIDs(field string, ids *[]string) ([]int64, error) {
	if ids == nil {
		return nil, nil
	}
	return parseIDs(field, *ids)
}

func toExercise(e store.Exercise) api.Exercise {
	vs := make([]api.Variation, len(e.Variations))
	for i, v := range e.Variations {
		vs[i] = toVariation(v)
	}
	return api.Exercise{
		Id: fmtID(e.ID), Name: e.Name, Archived: e.Archived,
		MuscleGroupIds: fmtIDs(e.GroupIDs),
		Variations:     vs, VariantCount: int(e.VariantCount), LastDone: dateOf(e.LastDone), CreatedAt: tsOf(e.CreatedAt),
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
	groups, err := parseIDs("muscle_group_ids", b.MuscleGroupIds)
	if err != nil {
		return store.NewExercise{}, err
	}
	f := b.FirstVariation
	n := store.NewExercise{Name: b.Name, GroupIDs: groups, Notes: f.Notes}
	if f.Tracking != nil {
		n.Tracking = string(*f.Tracking)
	}
	if f.Load != nil {
		n.Load = string(*f.Load)
	}
	n.ExtraGroupIDs, err = optIDs("extra_muscle_group_ids", f.ExtraMuscleGroupIds)
	return n, err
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
	if b.MuscleGroupIds != nil {
		groups, err := parseIDs("muscle_group_ids", *b.MuscleGroupIds)
		if err != nil {
			return nil, err
		}
		p.GroupIDs = &groups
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
	b := req.Body
	n := store.NewVariation{Name: b.Name, Notes: b.Notes}
	if b.ExistingVariationName != nil {
		n.ExistingName = *b.ExistingVariationName
	}
	if b.Tracking != nil {
		n.Tracking = string(*b.Tracking)
	}
	if b.Load != nil {
		n.Load = string(*b.Load)
	}
	if n.ExtraGroupIDs, err = optIDs("extra_muscle_group_ids", b.ExtraMuscleGroupIds); err != nil {
		return nil, err
	}
	v, err := store.CreateVariation(ctx, s.data, uid, id, n)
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
	p := store.VariationPatch{}
	if b.Name.IsSpecified() {
		p.NameSet = true
		if !b.Name.IsNull() {
			n := b.Name.MustGet()
			p.Name = &n
		}
	}
	if b.Tracking != nil {
		t := string(*b.Tracking)
		p.Tracking = &t
	}
	if b.Load != nil {
		l := string(*b.Load)
		p.Load = &l
	}
	if b.ExtraMuscleGroupIds != nil {
		p.ExtrasSet = true
		if p.Extras, err = parseIDs("extra_muscle_group_ids", *b.ExtraMuscleGroupIds); err != nil {
			return nil, err
		}
	}
	if b.Notes.IsSpecified() {
		p.NotesSet = true
		if !b.Notes.IsNull() {
			n := b.Notes.MustGet()
			p.Notes = &n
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
	in := store.MergeInput{Name: b.Name}
	if in.GroupIDs, err = parseIDs("muscle_group_ids", b.MuscleGroupIds); err != nil {
		return nil, err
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

func (s *Server) MoveVariation(ctx context.Context, req api.MoveVariationRequestObject) (api.MoveVariationResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	b := req.Body
	in := store.MoveInput{KeepGroups: b.KeepMuscleGroups != nil && *b.KeepMuscleGroups}
	if in.IntoID, err = parseOptID("into_id", b.IntoId); err != nil {
		return nil, err
	}
	if in.ExerciseID, err = parseOptID("exercise_id", b.ExerciseId); err != nil {
		return nil, err
	}
	if b.Name != nil {
		in.Name = *b.Name
	}
	if b.ExistingVariationName != nil {
		in.ExistingName = *b.ExistingVariationName
	}
	e, err := store.MoveVariation(ctx, s.data, uid, id, in)
	if err != nil {
		return nil, err
	}
	return api.MoveVariation200JSONResponse(toExercise(e)), nil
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
	p, err := store.GetExercisePage(ctx, s.data, uid, id, req.Params.Today.Format("2006-01-02"))
	if err != nil {
		return nil, err
	}
	out := api.ExercisePage{Exercise: toExercise(p.Exercise), Supersets: make([]api.Superset, len(p.Supersets)),
		Overview: toOverview(p.Overview), VariantStats: toVariantStats(p.VariantStats)}
	out.Variations = pageVariations(p)
	for i, ss := range p.Supersets {
		out.Supersets[i] = toSuperset(ss)
	}
	return api.GetExercisePage200JSONResponse(out), nil
}
