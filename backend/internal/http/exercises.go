package http

import (
	"context"
	"strings"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// nameFields returns a variation's display name and shown variation name.
// shortcut: M7 shim, replaced by #225 (the store computes display names from
// the count of unarchived variations; until then a variation named "Standard"
// is the hidden one, as the web did before).
func nameFields(exercise, variation string) (string, nullable.Nullable[string]) {
	if variation == "" || strings.EqualFold(variation, "standard") {
		return exercise, nullable.NewNullNullable[string]()
	}
	return exercise + " · " + variation, nullable.NewNullableWithValue(variation)
}

// toVariation maps a store variation onto the M7 shape, working out extras and
// effective groups from the exercise's primary and secondaries.
// shortcut: M7 shim, replaced by #225 (the store reads them from the view).
func toVariation(e store.Exercise, v store.Variation) api.Variation {
	display, shown := nameFields(e.Name, v.Name)
	exGroups := append([]int64{e.PrimaryGroupID}, e.SecondaryGroupIDs...)
	on := map[int64]bool{}
	for _, g := range exGroups {
		on[g] = true
	}
	extra := []int64{}
	if v.Groups != nil {
		for _, g := range append([]int64{v.Groups.Primary}, v.Groups.Secondary...) {
			if !on[g] {
				on[g] = true
				extra = append(extra, g)
			}
		}
	}
	return api.Variation{
		Id: fmtID(v.ID), ExerciseId: fmtID(v.ExerciseID), Name: nullable.NewNullableWithValue(v.Name),
		DisplayName: display, ExerciseName: e.Name, ShownVariationName: shown,
		SortOrder: int(v.SortOrder), Archived: v.Archived, Tracking: api.Tracking(v.Tracking), Load: api.Load(v.Load),
		Notes: nullableOf(v.Notes), ExtraMuscleGroupIds: fmtIDs(extra), EffectiveMuscleGroupIds: fmtIDs(append(exGroups, extra...)),
	}
}

// variationOut loads the variation's exercise to fill the M7 fields.
// shortcut: M7 shim, replaced by #225.
func (s *Server) variationOut(ctx context.Context, uid int64, v store.Variation, err error) (api.Variation, error) {
	if err != nil {
		return api.Variation{}, err
	}
	e, err := store.GetExercise(ctx, s.data, uid, v.ExerciseID)
	if err != nil {
		return api.Variation{}, err
	}
	return toVariation(e, v), nil
}

// groupsFrom splits M7's equal muscle groups into the store's primary and
// secondaries. shortcut: M7 shim, replaced by #225 (no primary after #224).
func groupsFrom(field string, ids []string) (int64, []int64, error) {
	if len(ids) == 0 {
		return 0, nil, &store.RuleError{Status: 400, Code: "muscle_groups_required", Message: "Choose at least one muscle group."}
	}
	n, err := parseIDs(field, ids)
	if err != nil {
		return 0, nil, err
	}
	return n[0], n[1:], nil
}

func toExercise(e store.Exercise) api.Exercise {
	vs := make([]api.Variation, len(e.Variations))
	for i, v := range e.Variations {
		vs[i] = toVariation(e, v)
	}
	return api.Exercise{
		Id: fmtID(e.ID), Name: e.Name, Archived: e.Archived,
		MuscleGroupIds: fmtIDs(append([]int64{e.PrimaryGroupID}, e.SecondaryGroupIDs...)),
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

// shortcut: M7 shim, replaced by #225 (first variation unnamed and with its
// extra groups; the store still names it "Standard" and ignores extras).
func newExerciseFrom(b api.ExerciseCreate) (store.NewExercise, error) {
	primary, secondary, err := groupsFrom("muscle_group_ids", b.MuscleGroupIds)
	if err != nil {
		return store.NewExercise{}, err
	}
	f := b.FirstVariation
	n := store.NewExercise{Name: b.Name, PrimaryGroupID: primary, SecondaryGroupIDs: secondary, Notes: f.Notes}
	if f.Tracking != nil {
		n.Tracking = string(*f.Tracking)
	}
	if f.Load != nil {
		n.Load = string(*f.Load)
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
	if b.MuscleGroupIds != nil {
		// shortcut: M7 shim, replaced by #225 (equal groups, no primary).
		primary, secondary, err := groupsFrom("muscle_group_ids", *b.MuscleGroupIds)
		if err != nil {
			return nil, err
		}
		p.PrimaryGroupID, p.SecondaryGroupIDs = &primary, &secondary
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
	// shortcut: M7 shim, replaced by #225 (existing_variation_name, tracking,
	// load, notes and extra groups are ignored; the store names an unnamed
	// first variation "Standard" and copies its tracking and load).
	sv, err := store.CreateVariation(ctx, s.data, uid, id, req.Body.Name)
	v, err := s.variationOut(ctx, uid, sv, err)
	if err != nil {
		return nil, err
	}
	return api.CreateVariation201JSONResponse(v), nil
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
	// shortcut: M7 shim, replaced by #225 (clearing a name, tracking, load and
	// extra groups are ignored; the store keeps tracking and load exercise-wide).
	p := store.VariationPatch{}
	if b.Name.IsSpecified() && !b.Name.IsNull() {
		n := b.Name.MustGet()
		p.Name = &n
	}
	if b.Notes.IsSpecified() {
		p.NotesSet = true
		if !b.Notes.IsNull() {
			n := b.Notes.MustGet()
			p.Notes = &n
		}
	}
	sv, err := store.UpdateVariation(ctx, s.data, uid, id, p)
	v, err := s.variationOut(ctx, uid, sv, err)
	if err != nil {
		return nil, err
	}
	return api.UpdateVariation200JSONResponse(v), nil
}

func (s *Server) MergeExercises(ctx context.Context, req api.MergeExercisesRequestObject) (api.MergeExercisesResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	b := req.Body
	in := store.MergeInput{Name: b.Name}
	// shortcut: M7 shim, replaced by #227 (equal groups, extras on variations).
	if in.PrimaryGroupID, in.SecondaryGroupIDs, err = groupsFrom("muscle_group_ids", b.MuscleGroupIds); err != nil {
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
	sv, err := store.SetVariationArchived(ctx, s.data, uid, id, true)
	v, err := s.variationOut(ctx, uid, sv, err)
	if err != nil {
		return nil, err
	}
	return api.ArchiveVariation200JSONResponse(v), nil
}

func (s *Server) UnarchiveVariation(ctx context.Context, req api.UnarchiveVariationRequestObject) (api.UnarchiveVariationResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	sv, err := store.SetVariationArchived(ctx, s.data, uid, id, false)
	v, err := s.variationOut(ctx, uid, sv, err)
	if err != nil {
		return nil, err
	}
	return api.UnarchiveVariation200JSONResponse(v), nil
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
	out := api.ExercisePage{Exercise: toExercise(p.Exercise), Supersets: make([]api.Superset, len(p.Supersets)),
		Overview: toOverview(p.Overview, req.Params.Today.Format("2006-01-02")), VariantStats: toVariantStats(p.VariantStats)}
	out.Variations = pageVariations(p, out.Exercise.Variations)
	for i, ss := range p.Supersets {
		out.Supersets[i] = toSuperset(ss)
	}
	return api.GetExercisePage200JSONResponse(out), nil
}
