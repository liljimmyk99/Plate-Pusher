package http

import (
	"github.com/oapi-codegen/nullable"

	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// Analytics handlers (use case 11). Everything is read-only.

// GetWeeklyAnalytics implements GET /v1/analytics/weekly: it totals reps and
// volume per week, muscle group and workout over a date range. ctx carries the
// signed-in user and req the request. It returns the weeks and workouts, or
// 400 for a bad range.
func (s *Server) GetWeeklyAnalytics(ctx context.Context, req api.GetWeeklyAnalyticsRequestObject) (api.GetWeeklyAnalyticsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	a, err := store.Weekly(ctx, s.data, uid, fmtDate(req.Params.From), fmtDate(req.Params.To))
	if err != nil {
		return nil, err
	}
	out := api.WeeklyAnalytics{Weeks: make([]api.WeekTotals, len(a.Weeks)), Workouts: make([]api.WorkoutVolume, len(a.Workouts))}
	for i, w := range a.Weeks {
		mgs := make([]api.MuscleGroupWeek, len(w.MuscleGroups))
		for j, m := range w.MuscleGroups {
			mgs[j] = api.MuscleGroupWeek{MuscleGroupId: fmtID(m.ID), Name: m.Name, Deprecated: m.Deprecated, Sets: int(m.Sets), Reps: int(m.Reps), Volume: m.Volume}
		}
		out.Weeks[i] = api.WeekTotals{
			WeekStart: api.Date{Time: mustDate(w.Start)}, WeekEnd: api.Date{Time: mustDate(w.End)},
			Workouts: int(w.Workouts), Sets: int(w.Sets), Reps: int(w.Reps), Volume: w.Volume, MuscleGroups: mgs,
		}
	}
	for i, w := range a.Workouts {
		out.Workouts[i] = api.WorkoutVolume{
			Id: fmtID(w.ID), Date: api.Date{Time: mustDate(w.Date)}, RoutineName: nullableOf(w.RoutineName),
			Sets: int(w.Sets), Reps: int(w.Reps), Volume: w.Volume,
		}
	}
	return api.GetWeeklyAnalytics200JSONResponse(out), nil
}

// dateOfStr returns s, a stored YYYY-MM-DD, as an API date.
func dateOfStr(s string) api.Date { return api.Date{Time: mustDate(s)} }

// toExerciseWeek returns the week w of an exercise as the API sends it.
func toExerciseWeek(w store.ExerciseWeek) api.ExerciseWeek {
	return api.ExerciseWeek{WeekStart: dateOfStr(w.Start), Sets: int(w.Sets), Reps: int(w.Reps), Volume: w.Volume}
}

// toOverview returns the exercise overview o as the API sends it.
func toOverview(o store.ExerciseOverview) api.ExerciseOverview {
	out := api.ExerciseOverview{ThisWeek: toExerciseWeek(o.ThisWeek), Weekly: make([]api.ExerciseWeek, len(o.Weekly)), LastDone: dateOf(o.LastDone)}
	for i, w := range o.Weekly {
		out.Weekly[i] = toExerciseWeek(w)
	}
	return out
}

// toVariantStats returns the variant stats ss as the API sends them.
func toVariantStats(ss []store.VariantStats) []api.VariantStats {
	out := make([]api.VariantStats, len(ss))
	for i, s := range ss {
		trend := make([]api.TrendPoint, len(s.Trend))
		for j, p := range s.Trend {
			trend[j] = api.TrendPoint{Date: dateOfStr(p.Date), Value: p.Value}
		}
		out[i] = api.VariantStats{VariantId: fmtID(s.VariantID), BestWeight: nullableOf(s.BestWeight),
			BestSeconds: nullableInt(s.BestSeconds), BestE1rm: nullableOf(s.BestE1RM), Trend: trend}
	}
	return out
}

// GetVariantProgression implements GET /v1/variants/{id}/progression: it
// charts a variant workout by workout, against its target load. ctx carries
// the signed-in user and req the request. It returns the points, oldest first,
// or 404.
func (s *Server) GetVariantProgression(ctx context.Context, req api.GetVariantProgressionRequestObject) (api.GetVariantProgressionResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	p, err := store.GetVariantProgression(ctx, s.data, uid, id)
	if err != nil {
		return nil, err
	}
	out := api.VariantProgression{Variant: toVariant(p.Variant), LowerIsBetter: p.LowerIsBetter, Points: make([]api.ProgressionPoint, len(p.Points))}
	for i, pt := range p.Points {
		out.Points[i] = api.ProgressionPoint{
			WorkoutId: fmtID(pt.WorkoutID), Date: dateOfStr(pt.Date),
			WorkingWeight: nullableOf(pt.WorkingWeight), StepWeights: nullableSlice(pt.StepWeights), Seconds: nullableInt(pt.Seconds),
			E1rm: nullableOf(pt.E1RM), TargetWeight: nullableOf(pt.TargetWeight), TargetSteps: nullableSlice(pt.TargetSteps),
			TargetSeconds: nullableInt(pt.TargetSeconds),
		}
	}
	return api.GetVariantProgression200JSONResponse(out), nil
}

// GetVariantHistory implements GET /v1/variants/{id}/history: it lists the
// workouts a variant was done in, with its sets. ctx carries the signed-in
// user and req the request. It returns one page, newest first, or 404.
func (s *Server) GetVariantHistory(ctx context.Context, req api.GetVariantHistoryRequestObject) (api.GetVariantHistoryResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	limit := 0
	if req.Params.Limit != nil {
		limit = *req.Params.Limit
	}
	p, err := store.GetVariantHistory(ctx, s.data, uid, id, req.Params.Cursor, limit)
	if err != nil {
		return nil, err
	}
	out := api.VariantHistory{Items: make([]api.VariantWorkout, len(p.Items)), NextCursor: nullableOf(p.NextCursor)}
	for i, it := range p.Items {
		out.Items[i] = api.VariantWorkout{WorkoutId: fmtID(it.WorkoutID), Date: dateOfStr(it.Date), RoutineName: nullableOf(it.RoutineName), Sets: toSets(it.Sets)}
	}
	return api.GetVariantHistory200JSONResponse(out), nil
}

// toPRs returns the personal records ps as the API sends them.
func toPRs(ps []store.PR) []api.PersonalRecord {
	out := make([]api.PersonalRecord, len(ps))
	for i, p := range ps {
		out[i] = api.PersonalRecord{
			Kind: api.PersonalRecordKind(p.Kind), Scope: api.PersonalRecordScope(p.Scope),
			ExerciseId: fmtID(p.ExerciseID), ExerciseName: p.ExerciseName, VariationId: fmtID(p.VariationID), Load: api.Load(p.Load),
			DisplayName: p.DisplayName, ShownVariationName: nullableOf(p.ShownVariationName),
			VariantId: nullableOf(fmtIDp(p.VariantID)), VariantLabel: nullableOf(p.VariantLabel),
			WorkoutId: fmtID(p.WorkoutID), Date: dateOfStr(p.Date), Value: p.Value, Weight: nullableOf(p.Weight), Previous: p.Previous,
		}
	}
	return out
}

// ListRecords implements GET /v1/analytics/records: it lists the newest
// personal records. ctx carries the signed-in user and req the request. It
// returns the records.
func (s *Server) ListRecords(ctx context.Context, req api.ListRecordsRequestObject) (api.ListRecordsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	limit := 0
	if req.Params.Limit != nil {
		limit = *req.Params.Limit
	}
	ps, err := store.RecentPRs(ctx, s.data, uid, limit)
	if err != nil {
		return nil, err
	}
	return api.ListRecords200JSONResponse(api.RecordList{Items: toPRs(ps)}), nil
}

// toFrequencyWeek returns the week w as the API sends it.
func toFrequencyWeek(w store.FrequencyWeek) api.FrequencyWeek {
	return api.FrequencyWeek{WeekStart: dateOfStr(w.Start), WeekEnd: dateOfStr(w.End), Workouts: int(w.Workouts), DaysTrained: int(w.DaysTrained)}
}

// GetFrequency implements GET /v1/analytics/frequency: it counts workouts per
// week and the weekly-goal and muscle-group streaks. ctx carries the signed-in
// user and req the request. It returns the weeks and streaks, or 400 for a bad
// date or number of weeks.
func (s *Server) GetFrequency(ctx context.Context, req api.GetFrequencyRequestObject) (api.GetFrequencyResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	n := 0
	if req.Params.Weeks != nil {
		n = *req.Params.Weeks
	}
	f, err := store.GetFrequency(ctx, s.data, uid, fmtDate(req.Params.Today), n)
	if err != nil {
		return nil, err
	}
	out := api.Frequency{Goal: int(f.Goal), GoalStreak: int(f.GoalStreak), ThisWeek: toFrequencyWeek(f.ThisWeek),
		Weeks: make([]api.FrequencyWeek, len(f.Weeks)), MuscleGroupStreaks: make([]api.MuscleGroupStreak, len(f.MuscleGroupStreaks))}
	for i, w := range f.Weeks {
		out.Weeks[i] = toFrequencyWeek(w)
	}
	for i, m := range f.MuscleGroupStreaks {
		lt := nullable.NewNullNullable[api.Date]()
		if m.LastTrained != nil {
			lt.Set(dateOfStr(*m.LastTrained))
		}
		out.MuscleGroupStreaks[i] = api.MuscleGroupStreak{MuscleGroupId: fmtID(m.ID), Name: m.Name, Deprecated: m.Deprecated,
			Streak: int(m.Streak), TrainedThisWeek: m.TrainedThisWeek, LastTrained: lt}
	}
	return api.GetFrequency200JSONResponse(out), nil
}

// pageVariations returns one row per variation of the exercise page p, in
// variation order, with its variants and its own est. 1RM and PRs (never
// combined across variations).
func pageVariations(p store.ExercisePage) []api.ExercisePageVariation {
	out := make([]api.ExercisePageVariation, len(p.Exercise.Variations))
	for i, sv := range p.Exercise.Variations {
		v := toVariation(sv)
		row := api.ExercisePageVariation{Variation: v, LastDone: nullable.NewNullNullable[api.Date](), E1rmSeries: []api.E1rmPoint{},
			BestE1rm: nullable.NewNullNullable[int64](), Prs: []api.PersonalRecord{}, Variants: []api.Variant{}}
		for _, vt := range p.Variants {
			if vt.VariationID == sv.ID {
				row.Variants = append(row.Variants, toVariant(vt))
			}
		}
		row.VariantCount = len(row.Variants)
		if st := p.VariationStats[sv.ID]; st != nil {
			row.LastDone, row.BestE1rm, row.Prs = dateOf(st.LastDone), nullableOf(st.BestE1RM), toPRs(st.PRs)
			for _, e := range st.E1RMSeries {
				row.E1rmSeries = append(row.E1rmSeries, api.E1rmPoint{WorkoutId: fmtID(e.WorkoutID), Date: dateOfStr(e.Date), E1rm: e.E1RM})
			}
		}
		out[i] = row
	}
	return out
}
