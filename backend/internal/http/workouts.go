package http

import (
	"context"
	"time"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// toSet returns the logged set s as the API sends it.
func toSet(s store.LoggedSet) api.LoggedSet {
	segs := make([]api.SetSegment, len(s.Segments))
	for i, g := range s.Segments {
		segs[i] = api.SetSegment{Weight: g.Weight, Reps: nullableInt(g.Reps), Seconds: nullableInt(g.Seconds), ToFailure: g.ToFailure}
	}
	return api.LoggedSet{
		Id: fmtID(s.ID), VariantId: fmtID(s.VariantID), SetNumber: int(s.SetNumber),
		RoundNumber: nullableInt(s.RoundNumber), ClientId: nullableOf(s.ClientID), Segments: segs,
	}
}

// toSets returns the logged sets ss as the API sends them.
func toSets(ss []store.LoggedSet) []api.LoggedSet {
	out := make([]api.LoggedSet, len(ss))
	for i, s := range ss {
		out[i] = toSet(s)
	}
	return out
}

// toEntry returns the workout entry e, with its sets and target prompts, as
// the API sends it.
func toEntry(e store.Entry) api.WorkoutEntry {
	out := api.WorkoutEntry{
		Id: fmtID(e.ID), Position: int(e.Position), Status: api.WorkoutEntryStatus(e.Status), AdHoc: e.AdHoc,
		Variant: nullable.NewNullNullable[api.Variant](), Superset: nullable.NewNullNullable[api.Superset](),
		SwappedFrom: nullable.NewNullNullable[api.Variant](), Notes: nullableOf(e.Notes),
		Sets: toSets(e.Sets), LastSets: toSets(e.LastSets),
		TargetPrompts: make([]api.TargetPrompt, len(e.Prompts)), TargetDecision: nullable.NewNullNullable[api.Decision](),
	}
	for i, p := range e.Prompts {
		out.TargetPrompts[i] = api.TargetPrompt{
			VariantId: fmtID(p.VariantID), ExerciseName: p.ExerciseName, DisplayName: p.DisplayName, ShownVariationName: nullableOf(p.ShownName), Style: api.Style(p.Style),
			CurrentWeight: nullableOf(p.CurrentWeight), LoggedWeight: nullableOf(p.LoggedWeight),
			CurrentSeconds: nullableInt(p.CurrentSeconds), LoggedSeconds: nullableInt(p.LoggedSeconds),
			CurrentSteps: nullableSlice(p.CurrentSteps), LoggedSteps: nullableSlice(p.LoggedSteps),
		}
	}
	if e.TargetDecision != nil {
		out.TargetDecision.Set(api.Decision(*e.TargetDecision))
	}
	if e.Variant != nil {
		out.Variant.Set(toVariant(*e.Variant))
	}
	if e.Superset != nil {
		out.Superset.Set(toSuperset(*e.Superset))
	}
	if e.SwappedFrom != nil {
		out.SwappedFrom.Set(toVariant(*e.SwappedFrom))
	}
	return out
}

// toWorkout returns the workout w with its entries as the API sends it.
func toWorkout(w store.Workout) api.Workout {
	entries := make([]api.WorkoutEntry, len(w.Entries))
	for i, e := range w.Entries {
		entries[i] = toEntry(e)
	}
	out := api.Workout{
		Id: fmtID(w.ID), RoutineId: nullableOf(fmtIDp(w.RoutineID)), RoutineName: nullableOf(w.RoutineName),
		Date: api.Date{Time: mustDate(w.Date)}, StartedAt: tsOf(w.StartedAt),
		FinishedAt: nullable.NewNullNullable[time.Time](), Notes: nullableOf(w.Notes), Entries: entries,
	}
	if w.FinishedAt != nil {
		if t := tsOf(*w.FinishedAt); t != nil {
			out.FinishedAt.Set(*t)
		}
	}
	return out
}

// mustDate returns s, a stored YYYY-MM-DD, as a time; the schema guarantees
// the shape.
func mustDate(s string) time.Time {
	t, _ := time.Parse("2006-01-02", s)
	return t
}

// fmtDate returns d as YYYY-MM-DD.
func fmtDate(d api.Date) string { return d.Format("2006-01-02") }

// StartWorkout implements POST /v1/workouts: it starts a workout from a
// routine, or an empty one. ctx carries the signed-in user and req the
// request. It returns the workout (201), 400, or 409 workout_in_progress.
func (s *Server) StartWorkout(ctx context.Context, req api.StartWorkoutRequestObject) (api.StartWorkoutResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	rid, err := parseOptID("routine_id", req.Body.RoutineId)
	if err != nil {
		return nil, err
	}
	w, err := store.StartWorkout(ctx, s.data, uid, rid, fmtDate(req.Body.Date))
	if err != nil {
		return nil, err
	}
	return api.StartWorkout201JSONResponse(toWorkout(w)), nil
}

// GetCurrentWorkout implements GET /v1/workouts/current: it reads the workout
// in progress. ctx carries the signed-in user. It returns the workout, or null
// when there is none.
func (s *Server) GetCurrentWorkout(ctx context.Context, _ api.GetCurrentWorkoutRequestObject) (api.GetCurrentWorkoutResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	w, err := store.CurrentWorkout(ctx, s.data, uid)
	if err != nil {
		return nil, err
	}
	out := api.CurrentWorkout{Workout: nullable.NewNullNullable[api.Workout]()}
	if w != nil {
		out.Workout.Set(toWorkout(*w))
	}
	return api.GetCurrentWorkout200JSONResponse(out), nil
}

// GetWorkout implements GET /v1/workouts/{id}: it reads a workout with its
// entries and sets. ctx carries the signed-in user and req the request. It
// returns the workout, or 404.
func (s *Server) GetWorkout(ctx context.Context, req api.GetWorkoutRequestObject) (api.GetWorkoutResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	w, err := store.GetWorkout(ctx, s.data, uid, id)
	if err != nil {
		return nil, err
	}
	return api.GetWorkout200JSONResponse(toWorkout(w)), nil
}

// DeleteWorkout implements DELETE /v1/workouts/{id}: it discards the workout
// in progress or deletes a past one. ctx carries the signed-in user and req
// the request. It returns 204, or 404.
func (s *Server) DeleteWorkout(ctx context.Context, req api.DeleteWorkoutRequestObject) (api.DeleteWorkoutResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if err := store.DeleteWorkout(ctx, s.data, uid, id); err != nil {
		return nil, err
	}
	return api.DeleteWorkout204Response{}, nil
}

// toTotals returns the totals t as the API sends them.
func toTotals(t store.Totals) api.WorkoutTotals {
	return api.WorkoutTotals{EntriesDone: int(t.EntriesDone), EntriesSkipped: int(t.EntriesSkipped), Sets: int(t.Sets), Reps: int(t.Reps), Volume: t.Volume}
}

// toSummary returns the finish summary sm as the API sends it.
func toSummary(sm store.Summary) api.WorkoutSummary {
	prompts := make([]api.WorkoutEntry, len(sm.Unanswered))
	for i, e := range sm.Unanswered {
		prompts[i] = toEntry(e)
	}
	return api.WorkoutSummary{Workout: toWorkout(sm.Workout), Totals: toTotals(sm.Totals), UnansweredPrompts: prompts, NewPrs: toPRs(sm.NewPRs)}
}

// FinishWorkout implements POST /v1/workouts/{id}/finish: it finishes a
// workout. ctx carries the signed-in user and req the request. It returns its
// summary, 404, or 409 workout_finished.
func (s *Server) FinishWorkout(ctx context.Context, req api.FinishWorkoutRequestObject) (api.FinishWorkoutResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if _, _, err := store.FinishWorkout(ctx, s.data, uid, id); err != nil {
		return nil, err
	}
	sm, err := store.GetSummary(ctx, s.data, uid, id)
	if err != nil {
		return nil, err
	}
	return api.FinishWorkout200JSONResponse(toSummary(sm)), nil
}

// GetWorkoutSummary implements GET /v1/workouts/{id}/summary: it reads a
// finished workout's summary. ctx carries the signed-in user and req the
// request. It returns the summary, 404, or 409 workout_not_finished.
func (s *Server) GetWorkoutSummary(ctx context.Context, req api.GetWorkoutSummaryRequestObject) (api.GetWorkoutSummaryResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	sm, err := store.GetSummary(ctx, s.data, uid, id)
	if err != nil {
		return nil, err
	}
	return api.GetWorkoutSummary200JSONResponse(toSummary(sm)), nil
}

// nullableSlice returns v as a response field that is always present: the
// list, or JSON null when it is nil.
func nullableSlice(v []int64) nullable.Nullable[[]int64] {
	if v == nil {
		return nullable.NewNullNullable[[]int64]()
	}
	return nullable.NewNullableWithValue(v)
}

// DecideTarget implements POST
// /v1/workouts/{id}/entries/{entry_id}/target-decision: it answers an entry's
// target prompt with update or keep. ctx carries the signed-in user and req
// the request. It returns the updated entry, 400, 404, or 409
// no_target_prompt.
func (s *Server) DecideTarget(ctx context.Context, req api.DecideTargetRequestObject) (api.DecideTargetResponseObject, error) {
	uid, wid, eid, err := entryPath(ctx, req.Id, req.EntryId)
	if err != nil {
		return nil, err
	}
	e, err := store.DecideTarget(ctx, s.data, uid, wid, eid, string(req.Body.Decision))
	if err != nil {
		return nil, err
	}
	return api.DecideTarget200JSONResponse(toEntry(e)), nil
}

// ListWorkouts implements GET /v1/workouts: it lists finished workouts,
// filtered by date range and routine. ctx carries the signed-in user and req
// the request. It returns one page, newest first, with each week's goal
// progress.
func (s *Server) ListWorkouts(ctx context.Context, req api.ListWorkoutsRequestObject) (api.ListWorkoutsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	f := store.HistoryFilter{RoutineID: req.Params.RoutineId, Cursor: req.Params.Cursor}
	if req.Params.From != nil {
		d := fmtDate(*req.Params.From)
		f.From = &d
	}
	if req.Params.To != nil {
		d := fmtDate(*req.Params.To)
		f.To = &d
	}
	if req.Params.Limit != nil {
		f.Limit = *req.Params.Limit
	}
	p, err := store.ListWorkouts(ctx, s.data, uid, f)
	if err != nil {
		return nil, err
	}
	out := api.WorkoutPage{Items: make([]api.WorkoutListItem, len(p.Items)), Weeks: make([]api.WeekProgress, len(p.Weeks)), NextCursor: nullableOf(p.NextCursor)}
	for i, r := range p.Items {
		out.Items[i] = api.WorkoutListItem{
			Id: fmtID(r.ID), RoutineId: nullableOf(fmtIDp(r.RoutineID)), RoutineName: nullableOf(r.RoutineName),
			Date: api.Date{Time: mustDate(r.Date)}, StartedAt: tsOf(r.StartedAt), FinishedAt: tsOf(r.FinishedAt),
			EntryCount: int(r.EntryCount), SetCount: int(r.SetCount), WeekStart: api.Date{Time: mustDate(r.WeekStart)}, PrCount: int(r.PRCount),
		}
	}
	for i, w := range p.Weeks {
		out.Weeks[i] = api.WeekProgress{WeekStart: api.Date{Time: mustDate(w.Start)}, WeekEnd: api.Date{Time: mustDate(w.End)}, Workouts: int(w.Workouts), Goal: int(w.Goal)}
	}
	return api.ListWorkouts200JSONResponse(out), nil
}

// UpdateWorkout implements PATCH /v1/workouts/{id}: it changes a workout's
// date or notes. ctx carries the signed-in user and req the request. It
// returns the updated workout, 400, or 404.
func (s *Server) UpdateWorkout(ctx context.Context, req api.UpdateWorkoutRequestObject) (api.UpdateWorkoutResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	var date *string
	if req.Body.Date != nil {
		d := fmtDate(*req.Body.Date)
		date = &d
	}
	var notes *string
	if v, err := req.Body.Notes.Get(); err == nil {
		notes = &v
	}
	w, err := store.UpdateWorkout(ctx, s.data, uid, id, date, req.Body.Notes.IsSpecified(), notes)
	if err != nil {
		return nil, err
	}
	return api.UpdateWorkout200JSONResponse(toWorkout(w)), nil
}
