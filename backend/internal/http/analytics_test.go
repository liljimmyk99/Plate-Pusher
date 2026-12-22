package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

// finishedWorkout starts the routine routineID on date as the user of tok, logs
// segs as one set on its first entry (no segs logs nothing) and finishes it. It
// returns the finish summary; any refusal from a fails the test. t only marks it
// as a helper.
func finishedWorkout(t *testing.T, a *testAPI, tok, routineID, date string, segs ...map[string]any) api.WorkoutSummary {
	t.Helper()
	var w api.Workout
	a.jsonCall("POST", "/v1/workouts", tok, map[string]any{"routine_id": routineID, "date": date}, 201, &w)
	if len(segs) > 0 {
		a.jsonCall("POST", "/v1/workouts/"+w.Id+"/entries/"+w.Entries[0].Id+"/sets", tok, map[string]any{"segments": segs}, 201, nil)
	}
	var sum api.WorkoutSummary
	a.jsonCall("POST", "/v1/workouts/"+w.Id+"/finish", tok, nil, 200, &sum)
	return sum
}

// seg returns the request body of one segment: reps at weight (hundredths of a
// pound).
func seg(weight, reps int) map[string]any { return map[string]any{"weight": weight, "reps": reps} }

func TestWeeklyAnalyticsAPI(t *testing.T) {
	a := newTestAPI(t)
	_, r := newRoutineWithVariant(t, a, tokMember, "Row")
	sum := finishedWorkout(t, a, tokMember, r.Id, "2026-11-24", seg(9500, 10))
	if sum.Totals.Volume != 95000 || sum.Totals.Reps != 10 {
		t.Fatalf("totals = %+v", sum.Totals)
	}
	var out api.WeeklyAnalytics
	a.jsonCall("GET", "/v1/analytics/weekly?from=2026-11-16&to=2026-11-29", tokMember, nil, 200, &out)
	if len(out.Weeks) != 2 || out.Weeks[1].Volume != 95000 || out.Weeks[1].Workouts != 1 || out.Weeks[0].Workouts != 0 ||
		len(out.Workouts) != 1 || out.Workouts[0].Id != sum.Workout.Id || out.Workouts[0].RoutineName.MustGet() != "Row day" {
		t.Fatalf("weekly = %+v", out)
	}
	if mg := out.Weeks[1].MuscleGroups; len(mg) != 1 || mg[0].Volume != 95000 || mg[0].Deprecated || len(out.Weeks[0].MuscleGroups) != 0 {
		t.Fatalf("muscle groups = %+v", out.Weeks)
	}
	a.jsonCall("GET", "/v1/analytics/weekly?from=2026-11-16&to=2026-11-29", tokAdmin, nil, 200, &out)
	if len(out.Workouts) != 0 {
		t.Fatal("another user's workouts are visible")
	}
	wantError(t, a.call("GET", "/v1/analytics/weekly?from=2026-11-29&to=2026-11-16", tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("GET", "/v1/analytics/weekly?from=2026-11-16", tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)
}

func TestVariantProgressionHistoryAndPageAPI(t *testing.T) {
	a := newTestAPI(t)
	v, r := newRoutineWithVariant(t, a, tokMember, "Row")
	finishedWorkout(t, a, tokMember, r.Id, "2026-11-10", seg(9000, 10))
	a.jsonCall("PATCH", "/v1/variants/"+v.Id, tokMember, map[string]any{"target_weight": 10000}, 200, nil)
	finishedWorkout(t, a, tokMember, r.Id, "2026-11-17", seg(10000, 10))
	var p api.VariantProgression
	a.jsonCall("GET", "/v1/variants/"+v.Id+"/progression", tokMember, nil, 200, &p)
	if len(p.Points) != 2 || p.LowerIsBetter || p.Points[0].TargetWeight.MustGet() != 9500 || p.Points[1].TargetWeight.MustGet() != 10000 ||
		p.Points[1].WorkingWeight.MustGet() != 10000 || p.Points[1].E1rm.MustGet() != 13333 || !p.Points[0].StepWeights.IsNull() {
		t.Fatalf("progression = %+v", p)
	}
	var h api.VariantHistory
	a.jsonCall("GET", "/v1/variants/"+v.Id+"/history?limit=1", tokMember, nil, 200, &h)
	if len(h.Items) != 1 || h.NextCursor.IsNull() || len(h.Items[0].Sets) != 1 || h.Items[0].RoutineName.MustGet() != "Row day" {
		t.Fatalf("history = %+v", h)
	}
	wantError(t, a.call("GET", "/v1/variants/"+v.Id+"/history?cursor=nope", tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("GET", "/v1/variants/"+v.Id+"/progression", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	wantError(t, a.call("GET", "/v1/variants/"+v.Id+"/history", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)

	var pg api.ExercisePage
	a.jsonCall("GET", "/v1/exercises/"+v.ExerciseId+"/page?today=2026-11-18", tokMember, nil, 200, &pg)
	if len(pg.Variations) != 1 || len(pg.Variations[0].E1rmSeries) != 2 || pg.Overview.ThisWeek.Sets != 1 || pg.Overview.LastDone.MustGet().Format("2006-01-02") != "2026-11-17" ||
		len(pg.VariantStats) != 1 || pg.VariantStats[0].BestWeight.MustGet() != 10000 || len(pg.VariantStats[0].Trend) != 2 ||
		pg.Variations[0].BestE1rm.MustGet() != 13333 || len(pg.Variations[0].Prs) != 2 || pg.Variations[0].VariantCount != 1 {
		t.Fatalf("page = %+v", pg)
	}
}

func TestRecordsAndSummaryAPI(t *testing.T) {
	a := newTestAPI(t)
	v, r := newRoutineWithVariant(t, a, tokMember, "Row")
	finishedWorkout(t, a, tokMember, r.Id, "2026-11-10", seg(9000, 10))
	sum := finishedWorkout(t, a, tokMember, r.Id, "2026-11-12", seg(9500, 10))
	// The finish summary names the variation.
	if p := sum.NewPrs[0]; p.VariationId != v.VariationId || p.DisplayName != v.DisplayName || p.ExerciseId != v.ExerciseId {
		t.Fatalf("pr names = %+v, variant %+v", p, v)
	}
	if len(sum.NewPrs) != 2 || sum.NewPrs[0].Scope != api.PersonalRecordScopeVariation || sum.NewPrs[0].Kind != api.PersonalRecordKindHeaviest ||
		sum.NewPrs[0].Value != 9500 || sum.NewPrs[0].Previous != 9000 || !sum.NewPrs[0].VariantId.IsNull() {
		t.Fatalf("new prs = %+v", sum.NewPrs)
	}
	var again api.WorkoutSummary
	a.jsonCall("GET", "/v1/workouts/"+sum.Workout.Id+"/summary", tokMember, nil, 200, &again)
	if len(again.NewPrs) != 2 || again.Totals.Volume != 95000 {
		t.Fatalf("summary again = %+v", again)
	}
	var recs api.RecordList
	a.jsonCall("GET", "/v1/analytics/records?limit=2", tokMember, nil, 200, &recs)
	if len(recs.Items) != 2 || recs.Items[0].WorkoutId != sum.Workout.Id {
		t.Fatalf("records = %+v", recs)
	}
	var page api.WorkoutPage
	a.jsonCall("GET", "/v1/workouts", tokMember, nil, 200, &page)
	if page.Items[0].PrCount != 2 || page.Items[1].PrCount != 0 {
		t.Fatalf("pr counts = %+v", page.Items)
	}
	a.jsonCall("GET", "/v1/analytics/records", tokAdmin, nil, 200, &recs)
	if len(recs.Items) != 0 {
		t.Fatal("another user's PRs are visible")
	}
	wantError(t, a.call("GET", "/v1/workouts/"+sum.Workout.Id+"/summary", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	var w api.Workout
	a.jsonCall("POST", "/v1/workouts", tokMember, map[string]any{"date": "2026-11-13"}, 201, &w)
	wantError(t, a.call("GET", "/v1/workouts/"+w.Id+"/summary", tokMember, ""), 409, "workout_not_finished")
}

func TestFrequencyAPI(t *testing.T) {
	a := newTestAPI(t)
	_, r := newRoutineWithVariant(t, a, tokMember, "Row")
	a.jsonCall("PATCH", "/v1/settings", tokMember, map[string]any{"weekly_goal": 1}, 200, nil)
	finishedWorkout(t, a, tokMember, r.Id, "2026-11-17", seg(9000, 10))
	finishedWorkout(t, a, tokMember, r.Id, "2026-11-24", seg(9000, 10))
	var f api.Frequency
	a.jsonCall("GET", "/v1/analytics/frequency?today=2026-11-25&weeks=3", tokMember, nil, 200, &f)
	if f.Goal != 1 || f.GoalStreak != 2 || len(f.Weeks) != 3 || f.ThisWeek.Workouts != 1 || f.ThisWeek.DaysTrained != 1 ||
		len(f.MuscleGroupStreaks) != 6 || f.MuscleGroupStreaks[0].Streak != 2 || !f.MuscleGroupStreaks[0].TrainedThisWeek {
		t.Fatalf("frequency = %+v", f)
	}
	wantError(t, a.call("GET", "/v1/analytics/frequency", tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("GET", "/v1/analytics/frequency?today=2026-11-25&weeks=500", tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)
	a.jsonCall("GET", "/v1/analytics/frequency?today=2026-11-25", tokAdmin, nil, 200, &f)
	if f.GoalStreak != 0 || len(f.Weeks) != 12 {
		t.Fatalf("admin = %+v", f)
	}
}
