package http

import (
	"context"
	"time"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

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

func toSets(ss []store.LoggedSet) []api.LoggedSet {
	out := make([]api.LoggedSet, len(ss))
	for i, s := range ss {
		out[i] = toSet(s)
	}
	return out
}

func toEntry(e store.Entry) api.WorkoutEntry {
	out := api.WorkoutEntry{
		Id: fmtID(e.ID), Position: int(e.Position), Status: api.WorkoutEntryStatus(e.Status), AdHoc: e.AdHoc,
		Variant: nullable.NewNullNullable[api.Variant](), Superset: nullable.NewNullNullable[api.Superset](),
		SwappedFrom: nullable.NewNullNullable[api.Variant](), Notes: nullableOf(e.Notes),
		Sets: toSets(e.Sets), LastSets: toSets(e.LastSets),
		TargetPrompts: make([]api.TargetPrompt, len(e.Prompts)), TargetDecision: nullable.NewNullNullable[api.Decision](),
	}
	for i, p := range e.Prompts {
		display, shown := nameFields(p.ExerciseName, p.VariationName) // shortcut: M7 shim, replaced by #225
		out.TargetPrompts[i] = api.TargetPrompt{
			VariantId: fmtID(p.VariantID), ExerciseName: p.ExerciseName, DisplayName: display, ShownVariationName: shown, Style: api.Style(p.Style),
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

// mustDate parses a stored YYYY-MM-DD; the schema guarantees the shape.
func mustDate(s string) time.Time {
	t, _ := time.Parse("2006-01-02", s)
	return t
}

func fmtDate(d api.Date) string { return d.Format("2006-01-02") }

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

func toTotals(t store.Totals) api.WorkoutTotals {
	return api.WorkoutTotals{EntriesDone: int(t.EntriesDone), EntriesSkipped: int(t.EntriesSkipped), Sets: int(t.Sets), Reps: int(t.Reps), Volume: t.Volume}
}

func toSummary(sm store.Summary) api.WorkoutSummary {
	prompts := make([]api.WorkoutEntry, len(sm.Unanswered))
	for i, e := range sm.Unanswered {
		prompts[i] = toEntry(e)
	}
	return api.WorkoutSummary{Workout: toWorkout(sm.Workout), Totals: toTotals(sm.Totals), UnansweredPrompts: prompts, NewPrs: toPRs(sm.NewPRs)}
}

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

func nullableSlice(v []int64) nullable.Nullable[[]int64] {
	if v == nil {
		return nullable.NewNullNullable[[]int64]()
	}
	return nullable.NewNullableWithValue(v)
}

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
