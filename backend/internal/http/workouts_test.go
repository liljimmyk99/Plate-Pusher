package http

import (
	"strings"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

// newRoutineWithVariant creates in a, as the user of tok, an exercise called
// name, a 3 × 10 @ 95 variant and a routine "<name> day" using it. It returns
// the variant and the routine. t only marks it as a helper.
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

func TestDeviationsAPI(t *testing.T) {
	a := newTestAPI(t)
	v, r := newRoutineWithVariant(t, a, tokMember, "Press")
	e := newExercise(t, a, tokMember, "Dip", map[string]any{"load": "bodyweight"})
	var w api.Workout
	a.jsonCall("POST", "/v1/workouts", tokMember, map[string]any{"routine_id": r.Id, "date": "2026-11-28"}, 201, &w)
	entry := "/v1/workouts/" + w.Id + "/entries/" + w.Entries[0].Id
	var got api.WorkoutEntry
	a.jsonCall("POST", entry+"/swap", tokMember, map[string]any{"scheme": map[string]any{"variation_id": e.Variations[0].Id, "style": "straight", "sets": 3, "reps": 8, "target_weight": 0}}, 200, &got)
	if got.SwappedFrom.MustGet().Id != v.Id || got.Variant.MustGet().ExerciseName != "Dip" {
		t.Fatalf("swap = %+v", got)
	}
	a.jsonCall("POST", entry+"/skip", tokMember, nil, 200, &got)
	a.jsonCall("POST", entry+"/unskip", tokMember, nil, 200, &got)
	a.jsonCall("PATCH", entry, tokMember, map[string]any{"notes": "felt good"}, 200, &got)
	if got.Status != "pending" || got.Notes.MustGet() != "felt good" {
		t.Fatalf("entry = %+v", got)
	}
	a.jsonCall("POST", "/v1/workouts/"+w.Id+"/entries", tokMember, map[string]any{"variant_id": v.Id}, 201, &w)
	if len(w.Entries) != 2 || !w.Entries[1].AdHoc {
		t.Fatalf("added = %+v", w.Entries)
	}
	a.jsonCall("PUT", "/v1/workouts/"+w.Id+"/entries/order", tokMember, map[string]any{"ids": []string{w.Entries[1].Id, w.Entries[0].Id}}, 200, &w)
	wantError(t, a.call("DELETE", "/v1/workouts/"+w.Id+"/entries/"+w.Entries[1].Id, tokMember, ""), 409, "entry_planned")
	a.jsonCall("DELETE", "/v1/workouts/"+w.Id+"/entries/"+w.Entries[0].Id, tokMember, nil, 200, &w)
	if len(w.Entries) != 1 {
		t.Fatalf("after delete = %d", len(w.Entries))
	}
	// The routine is unchanged.
	var after api.RoutineDetail
	a.jsonCall("GET", "/v1/routines/"+r.Id, tokMember, nil, 200, &after)
	if !after.UpdatedAt.Equal(*r.UpdatedAt) || len(after.Items) != 1 || after.Items[0].Variant.MustGet().Id != v.Id {
		t.Fatalf("routine changed: %+v", after)
	}
}

func TestTargetDecisionAPI(t *testing.T) {
	a := newTestAPI(t)
	v, r := newRoutineWithVariant(t, a, tokMember, "Squat")
	var w api.Workout
	a.jsonCall("POST", "/v1/workouts", tokMember, map[string]any{"routine_id": r.Id, "date": "2026-11-28"}, 201, &w)
	entry := "/v1/workouts/" + w.Id + "/entries/" + w.Entries[0].Id
	var e api.WorkoutEntry
	a.jsonCall("POST", entry+"/sets", tokMember, map[string]any{"segments": []any{map[string]any{"weight": 10000, "reps": 10}}}, 201, &e)
	if len(e.TargetPrompts) != 1 || e.TargetPrompts[0].LoggedWeight.MustGet() != 10000 || !e.TargetDecision.IsNull() || !e.TargetPrompts[0].CurrentSteps.IsNull() {
		t.Fatalf("prompt = %+v", e.TargetPrompts)
	}
	var sum api.WorkoutSummary
	a.jsonCall("POST", "/v1/workouts/"+w.Id+"/finish", tokMember, nil, 200, &sum)
	if len(sum.UnansweredPrompts) != 1 || sum.Totals.Sets != 1 || sum.Totals.Reps != 10 {
		t.Fatalf("summary = %+v", sum)
	}
	wantError(t, a.call("POST", entry+"/target-decision", tokMember, `{"decision":"maybe"}`), 400, api.ErrorErrorCodeInvalidRequest)
	a.jsonCall("POST", entry+"/target-decision", tokMember, map[string]any{"decision": "update"}, 200, &e)
	if e.TargetDecision.MustGet() != "update" {
		t.Fatalf("decision = %+v", e.TargetDecision)
	}
	a.jsonCall("GET", "/v1/variants/"+v.Id, tokMember, nil, 200, &v)
	if v.TargetWeight.MustGet() != 10000 {
		t.Fatalf("target = %d", v.TargetWeight.MustGet())
	}
	wantError(t, a.call("POST", entry+"/target-decision", tokMember, `{"decision":"update"}`), 409, "no_target_prompt")
}

func TestExpandShorthandAPI(t *testing.T) {
	a := newTestAPI(t)
	_, r := newRoutineWithVariant(t, a, tokMember, "Bench")
	var w api.Workout
	a.jsonCall("POST", "/v1/workouts", tokMember, map[string]any{"routine_id": r.Id, "date": "2026-11-28"}, 201, &w)
	base := "/v1/workouts/" + w.Id + "/entries/" + w.Entries[0].Id + "/sets"
	var e api.WorkoutEntry
	a.jsonCall("POST", base+"/expand", tokMember, map[string]any{"shorthand": "3x10 @135", "client_id": "k"}, 201, &e)
	a.jsonCall("POST", base+"/expand", tokMember, map[string]any{"shorthand": "3x10 @135", "client_id": "k"}, 200, &e)
	if len(e.Sets) != 3 || e.Sets[2].Segments[0].Weight != 13500 || e.Sets[2].ClientId.MustGet() != "k-3" || e.Sets[2].SetNumber != 3 {
		t.Fatalf("sets = %+v", e.Sets)
	}
	a.jsonCall("POST", base+"/expand", tokMember, map[string]any{"shorthand": "10@135 > 8@115 > 6@95"}, 201, &e)
	if len(e.Sets) != 4 || len(e.Sets[3].Segments) != 3 || e.Sets[3].Segments[2].Weight != 9500 {
		t.Fatalf("drop = %+v", e.Sets[3])
	}
	rec := a.call("POST", base+"/expand", tokMember, `{"shorthand":"3x10 @"}`)
	wantError(t, rec, 400, "invalid_shorthand")
	if !strings.Contains(rec.Body.String(), `"field":"shorthand"`) || !strings.Contains(rec.Body.String(), "position 7") {
		t.Fatalf("error body = %s", rec.Body)
	}
	wantError(t, a.call("POST", base+"/expand", tokMember, `{"shorthand":"3x10 BW"}`), 400, "invalid_shorthand")
	wantError(t, a.call("POST", base+"/expand", tokMember, `{"shorthand":"3x60s"}`), 400, "invalid_shorthand")
	wantError(t, a.call("POST", base+"/expand", tokAdmin, `{"shorthand":"3x10 @1"}`), 404, api.ErrorErrorCodeNotFound)
	// The set routes still match next to /expand.
	a.jsonCall("DELETE", base+"/"+e.Sets[0].Id, tokMember, nil, 200, &e)
}

func TestHistoryAPI(t *testing.T) {
	a := newTestAPI(t)
	_, r := newRoutineWithVariant(t, a, tokMember, "Lunge")
	var w api.Workout
	a.jsonCall("POST", "/v1/workouts", tokMember, map[string]any{"routine_id": r.Id, "date": "2026-11-23"}, 201, &w)
	a.jsonCall("POST", "/v1/workouts/"+w.Id+"/finish", tokMember, nil, 200, nil)
	var p api.WorkoutPage
	a.jsonCall("GET", "/v1/workouts?from=2026-11-01&routine_id="+r.Id, tokMember, nil, 200, &p)
	if len(p.Items) != 1 || p.Items[0].WeekStart.Format("2006-01-02") != "2026-11-23" || len(p.Weeks) != 1 || p.Weeks[0].Goal != 3 || !p.NextCursor.IsNull() {
		t.Fatalf("page = %+v", p)
	}
	a.jsonCall("GET", "/v1/workouts?routine_id=none", tokMember, nil, 200, &p)
	if len(p.Items) != 0 {
		t.Fatal("empty filter matched a routine workout")
	}
	wantError(t, a.call("GET", "/v1/workouts?routine_id=abc", tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)
	a.jsonCall("PATCH", "/v1/workouts/"+w.Id, tokMember, map[string]any{"date": "2026-11-22", "notes": "Deload"}, 200, &w)
	if w.Date.Format("2006-01-02") != "2026-11-22" || w.Notes.MustGet() != "Deload" {
		t.Fatalf("patched = %+v", w)
	}
	a.jsonCall("GET", "/v1/workouts", tokAdmin, nil, 200, &p)
	if len(p.Items) != 0 {
		t.Fatal("admin sees member history")
	}
}
