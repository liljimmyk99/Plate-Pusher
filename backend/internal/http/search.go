package http

import (
	"context"
	"strings"
	"unicode/utf8"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// Search implements GET /v1/search: it searches exercises, routines and
// workouts at once. The query is user content and is never logged. ctx carries
// the signed-in user and req the request. It returns the results, or 400 for a
// blank or too long query.
func (s *Server) Search(ctx context.Context, req api.SearchRequestObject) (api.SearchResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	q := req.Params.Q
	if strings.TrimSpace(q) == "" {
		return nil, &store.ValidationError{Field: "q", Issue: "is required"}
	}
	if utf8.RuneCountInString(q) > 100 {
		return nil, &store.ValidationError{Field: "q", Issue: "is at most 100 characters"}
	}
	offset := 0
	if req.Params.WorkoutsOffset != nil {
		offset = *req.Params.WorkoutsOffset
	}
	if offset < 0 {
		return nil, &store.ValidationError{Field: "workouts_offset", Issue: "can't be negative"}
	}
	found, err := store.Search(ctx, s.data, uid, q, offset)
	if err != nil {
		return nil, err
	}
	return api.Search200JSONResponse(toSearchResults(found)), nil
}

// toSearchResults returns the results r as the API sends them.
func toSearchResults(r store.SearchResults) api.SearchResults {
	out := api.SearchResults{
		Exercises:    make([]api.SearchExercise, len(r.Exercises)),
		Routines:     make([]api.SearchRoutine, len(r.Routines)),
		Workouts:     make([]api.SearchWorkout, len(r.Workouts)),
		WorkoutTotal: r.WorkoutTotal,
	}
	for i, e := range r.Exercises {
		vs := make([]api.SearchVariation, len(e.MatchedVariations))
		for j, v := range e.MatchedVariations {
			vs[j] = api.SearchVariation{Id: fmtID(v.ID), Name: nullableOf(v.Name), DisplayName: v.DisplayName,
				ExerciseName: v.ExerciseName, ShownVariationName: nullableOf(v.ShownName), Archived: v.Archived}
		}
		out.Exercises[i] = api.SearchExercise{Id: fmtID(e.ID), Name: e.Name, Archived: e.Archived, MatchedVariations: vs}
	}
	for i, rt := range r.Routines {
		out.Routines[i] = api.SearchRoutine{Id: fmtID(rt.ID), Name: rt.Name,
			GroupName: nullableOf(rt.GroupName), MatchedIn: nullableOf(rt.MatchedIn)}
	}
	for i, w := range r.Workouts {
		out.Workouts[i] = api.SearchWorkout{Id: fmtID(w.ID), Date: api.Date{Time: mustDate(w.Date)},
			RoutineName: nullableOf(w.RoutineName), MatchedIn: nullableOf(w.MatchedIn)}
	}
	return out
}
