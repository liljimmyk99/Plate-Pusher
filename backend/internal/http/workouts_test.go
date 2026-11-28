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

func TestSetLoggingAPI(t *testing.T) {
	a := newTestAPI(t)
	_, r := newRoutineWithVariant(t, a, tokMember, "Row")
	var w api.Workout
	a.jsonCall("POST", "/v1/workouts", tokMember, map[string]any{"routine_id": r.Id, "date": "2026-11-28"}, 201, &w)
	base := "/v1/workouts/" + w.Id + "/entries/" + w.Entries[0].Id + "/sets"
	body := map[string]any{"client_id": "abc", "segments": []any{map[string]any{"weight": 9500, "reps": 10}}}
	var e api.WorkoutEntry
	a.jsonCall("POST", base, tokMember, body, 201, &e)
	a.jsonCall("POST", base, tokMember, body, 200, &e) // retry: nothing new
	if len(e.Sets) != 1 || e.Sets[0].ClientId.MustGet() != "abc" {
		t.Fatalf("after retry = %+v", e.Sets)
	}
	// One drop set: three segments, any direction.
	a.jsonCall("POST", base, tokMember, map[string]any{"segments": []any{
		map[string]any{"weight": 9500, "reps": 8}, map[string]any{"weight": 11500, "reps": 6}, map[string]any{"weight": 7500, "reps": 10},
	}}, 201, &e)
	if len(e.Sets) != 2 || len(e.Sets[1].Segments) != 3 || e.Sets[1].Segments[1].Reps.MustGet() != 6 || !e.Sets[1].Segments[0].Seconds.IsNull() {
		t.Fatalf("drop = %+v", e.Sets[1])
	}
	wantError(t, a.call("POST", base, tokMember, `{"segments":[{"weight":-100,"reps":5}]}`), 400, "negative_weight")
	wantError(t, a.call("POST", base, tokMember, `{"segments":[{"weight":100,"seconds":5}]}`), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("POST", base, tokMember, `{"segments":[{"weight":100.5,"reps":5}]}`), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("POST", base, tokAdmin, `{"segments":[{"weight":100,"reps":5}]}`), 404, api.ErrorErrorCodeNotFound)
	a.jsonCall("PATCH", base+"/"+e.Sets[0].Id, tokMember, map[string]any{"segments": []any{map[string]any{"weight": 10000, "reps": 9}}}, 200, &e)
	if e.Sets[0].Segments[0].Weight != 10000 {
		t.Fatalf("updated = %+v", e.Sets[0])
	}
	a.jsonCall("DELETE", base+"/"+e.Sets[0].Id, tokMember, nil, 200, &e)
	if len(e.Sets) != 1 || e.Sets[0].SetNumber != 1 {
		t.Fatalf("after delete = %+v", e.Sets)
	}
	// The variant's target is untouched by logging.
	var v api.Variant
	a.jsonCall("GET", "/v1/variants/"+w.Entries[0].Variant.MustGet().Id, tokMember, nil, 200, &v)
	if v.TargetWeight.MustGet() != 9500 {
		t.Fatalf("target = %d", v.TargetWeight.MustGet())
	}
}
