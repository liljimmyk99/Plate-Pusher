package http

import (
	"github.com/oapi-codegen/nullable"

	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// Analytics handlers (use case 11). Everything is read-only.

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

func dateOfStr(s string) api.Date { return api.Date{Time: mustDate(s)} }

func toExerciseWeek(w store.ExerciseWeek) api.ExerciseWeek {
	return api.ExerciseWeek{WeekStart: dateOfStr(w.Start), Sets: int(w.Sets), Reps: int(w.Reps), Volume: w.Volume}
}

func toOverview(o store.ExerciseOverview) api.ExerciseOverview {
	out := api.ExerciseOverview{ThisWeek: toExerciseWeek(o.ThisWeek), Weekly: make([]api.ExerciseWeek, len(o.Weekly)), LastDone: dateOf(o.LastDone)}
	for i, w := range o.Weekly {
		out.Weekly[i] = toExerciseWeek(w)
	}
	return out
}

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

func toFrequencyWeek(w store.FrequencyWeek) api.FrequencyWeek {
	return api.FrequencyWeek{WeekStart: dateOfStr(w.Start), WeekEnd: dateOfStr(w.End), Workouts: int(w.Workouts), DaysTrained: int(w.DaysTrained)}
}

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

// pageVariations is one row per variation, in variation order, with its
// variants and its own est. 1RM and PRs (never combined across variations).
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
