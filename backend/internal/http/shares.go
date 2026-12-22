package http

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// Share files (use case 21). The file has the same JSON as the generated
// ShareFile; the store checks and uses plain structs, so the two are
// converted through JSON. A field a client leaves out of a nullable property
// reads as its zero value, which the store's checks then judge. The contents
// of a share are never logged: no handler here passes one to a logger.

// toStoreShare returns the API's share file a as the store's; both have the
// same JSON.
func toStoreShare(a api.ShareFile) (store.ShareFile, error) {
	var f store.ShareFile
	b, err := json.Marshal(a)
	if err == nil {
		err = json.Unmarshal(b, &f)
	}
	return f, err
}

// fromStoreShare returns the store's share file f as the API's; both have the
// same JSON.
func fromStoreShare(f store.ShareFile) (api.ShareFile, error) {
	var a api.ShareFile
	b, err := json.Marshal(f)
	if err == nil {
		err = json.Unmarshal(b, &a)
	}
	return a, err
}

// shareOut returns the share file f as the API's. err is the error of the
// store call that built it, which is passed on, so the two calls nest.
func (s *Server) shareOut(f store.ShareFile, err error) (api.ShareFile, error) {
	if err != nil {
		return api.ShareFile{}, err
	}
	return fromStoreShare(f)
}

// weightsOn reports whether p, the optional weights parameter, asks for
// weights; they are on by default.
func weightsOn(p *bool) bool { return p == nil || *p }

// GetRoutineShare implements GET /v1/routines/{id}/share: it builds a
// routine's share file, with weights unless left out. ctx carries the
// signed-in user and req the request. It returns the file, or 404.
func (s *Server) GetRoutineShare(ctx context.Context, req api.GetRoutineShareRequestObject) (api.GetRoutineShareResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	f, err := s.shareOut(store.BuildRoutineShare(ctx, s.data, uid, id, weightsOn(req.Params.Weights)))
	if err != nil {
		return nil, err
	}
	return api.GetRoutineShare200JSONResponse(f), nil
}

// GetExerciseShare implements GET /v1/exercises/{id}/share: it builds an
// exercise's share file, with weights unless left out. ctx carries the
// signed-in user and req the request. It returns the file, or 404.
func (s *Server) GetExerciseShare(ctx context.Context, req api.GetExerciseShareRequestObject) (api.GetExerciseShareResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	f, err := s.shareOut(store.BuildExerciseShare(ctx, s.data, uid, id, weightsOn(req.Params.Weights)))
	if err != nil {
		return nil, err
	}
	return api.GetExerciseShare200JSONResponse(f), nil
}

// GetLibraryShare implements GET /v1/shares/library: it builds the share file
// of every exercise, with weights unless left out. ctx carries the signed-in
// user and req the request. It returns the file, or 400 when there is nothing
// to export or too much.
func (s *Server) GetLibraryShare(ctx context.Context, req api.GetLibraryShareRequestObject) (api.GetLibraryShareResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	f, err := s.shareOut(store.BuildLibraryShare(ctx, s.data, uid, weightsOn(req.Params.Weights)))
	if err != nil {
		return nil, err
	}
	return api.GetLibraryShare200JSONResponse(f), nil
}

// GetWorkoutShare implements GET /v1/workouts/{id}/share: it builds a finished
// workout's share file, with weights unless left out. ctx carries the
// signed-in user and req the request. It returns the file, 404, or 409
// workout_in_progress.
func (s *Server) GetWorkoutShare(ctx context.Context, req api.GetWorkoutShareRequestObject) (api.GetWorkoutShareResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	f, err := s.shareOut(store.BuildWorkoutShare(ctx, s.data, uid, id, weightsOn(req.Params.Weights)))
	if err != nil {
		return nil, err
	}
	return api.GetWorkoutShare200JSONResponse(f), nil
}

// PreviewShare implements POST /v1/shares/preview: it reviews a share file
// against the user's library. Nothing is stored. ctx carries the signed-in
// user and req the request. It returns the review, or 400 invalid_share.
func (s *Server) PreviewShare(ctx context.Context, req api.PreviewShareRequestObject) (api.PreviewShareResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body == nil {
		return nil, &store.ValidationError{Field: "body", Issue: "is required"}
	}
	f, err := toStoreShare(*req.Body)
	if err != nil {
		return nil, &store.RuleError{Status: 400, Code: "invalid_share", Message: "This share file isn't valid."}
	}
	p, err := store.PreviewShare(ctx, s.data, uid, &f)
	if err != nil {
		return nil, err
	}
	names := make([]api.ImportName, len(p.Names))
	for i, n := range p.Names {
		names[i] = toImportName(n)
	}
	groups := make([]map[string]any, len(p.Groups))
	for i, g := range p.Groups {
		var match any
		if g.Match != nil {
			match = map[string]any{"id": fmtID(g.Match.ID), "name": g.Match.Name, "deprecated": g.Match.Deprecated}
		}
		groups[i] = map[string]any{"name": g.Name, "match": match}
	}
	variants := make([]map[string]any, len(p.VariantReviews))
	for i, v := range p.VariantReviews {
		status := "new"
		if v.Existing {
			status = "existing"
		}
		variants[i] = map[string]any{"ref": v.Ref, "exercise": v.Exercise, "variation": v.Variation, "label": v.Label,
			"status": status, "own_target": v.OwnTarget}
	}
	body, err := json.Marshal(map[string]any{
		"kind": p.Kind, "name": p.Name, "includes_weights": p.IncludesWeights,
		"counts": map[string]int{"exercises": p.Exercises, "variants": p.Variants, "supersets": p.Supersets, "items": p.Items},
		"names":  names, "groups": groups, "variants": variants,
		"routine_name": p.RoutineName, "routine_name_taken": p.RoutineNameTaken,
	})
	var out api.ShareReview
	if err == nil {
		err = json.Unmarshal(body, &out)
	}
	if err != nil {
		return nil, err
	}
	return api.PreviewShare200JSONResponse(out), nil
}

// ImportShare implements POST /v1/shares/import: it copies a share file into
// the user's library with the review's answers. ctx carries the signed-in user
// and req the request. It returns the new import, routine and exercise ids
// (201), 400 invalid_share, or 409 while a question is unanswered.
func (s *Server) ImportShare(ctx context.Context, req api.ImportShareRequestObject) (api.ImportShareResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body == nil {
		return nil, &store.ValidationError{Field: "body", Issue: "is required"}
	}
	b := req.Body
	in := store.ShareImportInput{}
	if in.Share, err = toStoreShare(b.Share); err != nil {
		return nil, &store.RuleError{Status: 400, Code: "invalid_share", Message: "This share file isn't valid."}
	}
	if b.RoutineName != nil {
		in.RoutineName = *b.RoutineName
	}
	if in.RoutineGroupID, err = parseOptID("routine_group_id", b.RoutineGroupId); err != nil {
		return nil, err
	}
	in.SaveAsRoutine = b.SaveAsRoutine != nil && *b.SaveAsRoutine
	if b.Resolutions != nil {
		if in.Resolutions, err = toResolutions(*b.Resolutions); err != nil {
			return nil, err
		}
	}
	if b.VariationMap != nil {
		for _, m := range *b.VariationMap {
			ids, err := parseIDs("variation_map", []string{m.VariationId})
			if err != nil {
				return nil, err
			}
			in.VariationMap = append(in.VariationMap, store.ShareVariationMap{Exercise: m.Exercise, Variation: nullableValue(m.Variation), VariationID: ids[0]})
		}
	}
	if b.SkipVariations != nil {
		for _, r := range *b.SkipVariations {
			in.SkipVariations = append(in.SkipVariations, store.ShareVariationRef{Exercise: r.Exercise, Variation: nullableValue(r.Variation)})
		}
	}
	if b.Groups != nil {
		for _, g := range *b.Groups {
			a := store.ShareGroupAnswer{Name: g.Name, Create: g.Create != nil && *g.Create}
			if a.MuscleGroupID, err = parseOptID("groups", g.MuscleGroupId); err != nil {
				return nil, err
			}
			if a.MuscleGroupID != nil && a.Create {
				return nil, &store.ValidationError{Field: "groups", Issue: fmt.Sprintf("%q can't be both picked and created", g.Name)}
			}
			in.Groups = append(in.Groups, a)
		}
	}
	if b.Targets != nil {
		for _, t := range *b.Targets {
			a := store.ShareTargetAnswer{Ref: t.Ref, Weight: t.TargetWeight}
			if t.TargetSeconds != nil {
				v := int64(*t.TargetSeconds)
				a.Seconds = &v
			}
			if t.StepWeights != nil {
				a.StepWeights = append([]int64{}, (*t.StepWeights)...)
			}
			in.Targets = append(in.Targets, a)
		}
	}
	r, err := store.ImportShare(ctx, s.data, uid, in)
	if err != nil {
		return nil, err
	}
	out := api.ShareImportResult{ImportId: fmtID(r.ImportID), RoutineId: fmtIDp(r.RoutineID), ExerciseId: fmtIDp(r.ExerciseID)}
	return api.ImportShare201JSONResponse(out), nil
}
