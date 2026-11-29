package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

// finishedWorkout starts a routine, logs the given segments as one set on its
// first entry and finishes it.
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
	a.jsonCall("GET", "/v1/analytics/weekly?from=2026-11-16&to=2026-11-29", tokAdmin, nil, 200, &out)
	if len(out.Workouts) != 0 {
		t.Fatal("another user's workouts are visible")
	}
	wantError(t, a.call("GET", "/v1/analytics/weekly?from=2026-11-29&to=2026-11-16", tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("GET", "/v1/analytics/weekly?from=2026-11-16", tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)
}
