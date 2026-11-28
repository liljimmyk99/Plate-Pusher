package http

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

// newRoutineWithVariant creates an exercise, a 3 × 10 @ 95 variant and a
// routine using it.
func newRoutineWithVariant(t *testing.T, a *testAPI, tok, name string) (api.Variant, api.RoutineDetail) {
	t.Helper()
	e := newExercise(t, a, tok, name, nil)
	var v api.Variant
	a.jsonCall("POST", "/v1/variants", tok, map[string]any{"variation_id": e.Variations[0].Id, "style": "straight", "sets": 3, "reps": 10, "target_weight": 9500}, 201, &v)
	var r api.RoutineDetail
	a.jsonCall("POST", "/v1/routines", tok, map[string]any{"name": name + " day", "items": []any{map[string]any{"variant_id": v.Id}}}, 201, &r)
	return v, r
}

func TestWorkoutLifecycleAPI(t *testing.T) {
	a := newTestAPI(t)
	v, r := newRoutineWithVariant(t, a, tokMember, "Curl")
	var cur api.CurrentWorkout
	a.jsonCall("GET", "/v1/workouts/current", tokMember, nil, 200, &cur)
	if !cur.Workout.IsNull() {
		t.Fatal("a workout is current before starting")
	}
	var w api.Workout
	a.jsonCall("POST", "/v1/workouts", tokMember, map[string]any{"routine_id": r.Id, "date": "2026-11-28"}, 201, &w)
	if w.RoutineName.MustGet() != "Curl day" || len(w.Entries) != 1 || w.Entries[0].Variant.MustGet().Id != v.Id || !w.FinishedAt.IsNull() || w.StartedAt == nil {
		t.Fatalf("started = %+v", w)
	}
	wantError(t, a.call("POST", "/v1/workouts", tokMember, `{"date":"2026-11-28"}`), 409, "workout_in_progress")
	wantError(t, a.call("POST", "/v1/workouts", tokAdmin, `{"date":"28/11/2026"}`), 400, api.ErrorErrorCodeInvalidRequest)
	a.jsonCall("GET", "/v1/workouts/current", tokMember, nil, 200, &cur)
	if cur.Workout.MustGet().Id != w.Id {
		t.Fatal("current is not the started workout")
	}
	wantError(t, a.call("GET", "/v1/workouts/"+w.Id, tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)

	var sum api.WorkoutSummary
	a.jsonCall("POST", "/v1/workouts/"+w.Id+"/finish", tokMember, nil, 200, &sum)
	if sum.Workout.FinishedAt.IsNull() || sum.Totals.EntriesSkipped != 1 || sum.Workout.Entries[0].Status != "skipped" {
		t.Fatalf("summary = %+v", sum)
	}
	wantError(t, a.call("POST", "/v1/workouts/"+w.Id+"/finish", tokMember, ""), 409, "workout_finished")

	// Empty workout, then discard it.
	a.jsonCall("POST", "/v1/workouts", tokMember, map[string]any{"date": "2026-11-29"}, 201, &w)
	if !w.RoutineId.IsNull() || !w.RoutineName.IsNull() || len(w.Entries) != 0 {
		t.Fatalf("empty = %+v", w)
	}
	a.jsonCall("DELETE", "/v1/workouts/"+w.Id, tokMember, nil, 204, nil)
	wantError(t, a.call("GET", "/v1/workouts/"+w.Id, tokMember, ""), 404, api.ErrorErrorCodeNotFound)
}
