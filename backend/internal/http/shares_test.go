package http

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"reflect"
	"strings"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

// shareFixture builds a routine in tokMember's library in a that holds every
// kind of variant: straight, failure, drop, timed, bodyweight, assisted and a
// superset. It returns the routine id. t only marks it as a helper.
func shareFixture(t *testing.T, a *testAPI) string {
	t.Helper()
	tok := tokMember
	// variant creates a variant with the scheme in body, for the variation with
	// id variation, and returns it.
	variant := func(variation string, body map[string]any) api.Variant {
		body["variation_id"] = variation
		var v api.Variant
		a.jsonCall("POST", "/v1/variants", tok, body, 201, &v)
		return v
	}
	bench := newExercise(t, a, tok, "Bench Press", map[string]any{"notes": "Elbows tucked"})
	var incline api.Variation
	a.jsonCall("POST", "/v1/exercises/"+bench.Id+"/variations", tok, map[string]string{"name": "Incline", "existing_variation_name": "Standard"}, 201, &incline)
	straight := variant(bench.Variations[0].Id, map[string]any{"style": "straight", "sets": 3, "reps": 10, "target_weight": 13500})
	failure := variant(incline.Id, map[string]any{"style": "straight", "sets": 3, "to_failure": true, "target_weight": 10000})
	drop := variant(incline.Id, map[string]any{"style": "drop", "sets": 1, "steps": []map[string]any{
		{"reps": 10, "target_weight": 13500}, {"reps": 8, "target_weight": 11500}, {"reps": 6, "target_weight": 9500}}})
	plank := newExercise(t, a, tok, "Plank", map[string]any{"tracking": "duration"})
	timed := variant(plank.Variations[0].Id, map[string]any{"style": "straight", "sets": 3, "target_seconds": 60})
	dip := newExercise(t, a, tok, "Dip", map[string]any{"load": "bodyweight"})
	bw := variant(dip.Variations[0].Id, map[string]any{"style": "straight", "sets": 3, "reps": 8, "target_weight": 2500})
	pull := newExercise(t, a, tok, "Pull-up", map[string]any{"load": "assisted"})
	assisted := variant(pull.Variations[0].Id, map[string]any{"style": "straight", "sets": 3, "reps": 6, "target_weight": 5000})
	curl := newExercise(t, a, tok, "Curl", nil)
	push := newExercise(t, a, tok, "Pushdown", nil)
	// member returns the request body of a superset member: 3 straight sets of
	// reps at weight w for the variation with id variation.
	member := func(variation string, reps, w int) map[string]any {
		return map[string]any{"scheme": map[string]any{"variation_id": variation, "style": "straight", "sets": 3, "reps": reps, "target_weight": w}}
	}
	var ss api.Superset
	a.jsonCall("POST", "/v1/supersets", tok, map[string]any{"name": "Arms", "members": []any{
		member(curl.Variations[0].Id, 12, 2500), member(push.Variations[0].Id, 12, 5000)}}, 201, &ss)
	items := []any{}
	for _, v := range []api.Variant{straight, failure, drop, timed, bw, assisted} {
		items = append(items, map[string]any{"variant_id": v.Id})
	}
	items = append(items, map[string]any{"superset_id": ss.Id})
	var r api.RoutineDetail
	a.jsonCall("POST", "/v1/routines", tok, map[string]any{"name": "Push A", "items": items}, 201, &r)
	return r.Id
}

// scrub drops ids and bookkeeping from v, decoded JSON, so two accounts' plans
// compare equal. It changes v in place and returns it.
func scrub(v any) any {
	switch x := v.(type) {
	case map[string]any:
		for k, val := range x {
			switch {
			case k == "id" || strings.HasSuffix(k, "_id"), k == "created_at", k == "updated_at", k == "used_by", k == "last_done",
				k == "sort_order", k == "suggested", k == "position":
				delete(x, k)
			default:
				x[k] = scrub(val)
			}
		}
	case []any:
		for i := range x {
			x[i] = scrub(x[i])
		}
	}
	return v
}

// scrubbed gets path from a as the user of tok and returns the decoded answer
// without its ids and bookkeeping (see scrub). Any status but 200 fails t.
func scrubbed(t *testing.T, a *testAPI, tok, path string) any {
	t.Helper()
	rec := a.call("GET", path, tok, "")
	if rec.Code != 200 {
		t.Fatalf("GET %s = %d %s", path, rec.Code, rec.Body)
	}
	var v any
	json.Unmarshal(rec.Body.Bytes(), &v)
	return scrub(v)
}

// shareBody gets the share at path from a as the user of tok and returns it as
// decoded JSON. t only marks it as a helper.
func shareBody(t *testing.T, a *testAPI, tok, path string) map[string]any {
	t.Helper()
	var m map[string]any
	a.jsonCall("GET", path, tok, nil, 200, &m)
	return m
}

// newAnswers returns answers marking every exercise name in share as new, as a
// recipient with an empty library would. t, a and tok are unused.
func newAnswers(t *testing.T, a *testAPI, tok string, share map[string]any) []any {
	var out []any
	for _, e := range share["exercises"].([]any) {
		out = append(out, map[string]any{"name": e.(map[string]any)["name"], "action": "new"})
	}
	return out
}

func TestShareRoundTripGivesAnEqualPlan(t *testing.T) {
	a := newTestAPI(t)
	rid := shareFixture(t, a)
	share := shareBody(t, a, tokMember, "/v1/routines/"+rid+"/share")
	if share["format"] != "plate-pusher-share" || share["kind"] != "routine" || share["workout"] != nil || share["includes_weights"] != true {
		t.Fatalf("share = %v", share)
	}
	raw, _ := json.Marshal(share)
	for _, bad := range []string{`"id"`, `"alias`, `"archived"`, `"group_id"`} {
		if strings.Contains(string(raw), bad) {
			t.Fatalf("share leaks %s: %s", bad, raw)
		}
	}
	var rv api.ShareReview
	a.jsonCall("POST", "/v1/shares/preview", tokAdmin, share, 200, &rv)
	if rv.Kind != "routine" || rv.Name != "Push A" || rv.RoutineNameTaken || rv.Counts.Exercises != 6 || rv.Counts.Supersets != 1 || len(rv.Variants) != 8 {
		t.Fatalf("review = %+v", rv)
	}
	for _, g := range rv.Groups {
		if g.Match.IsNull() {
			t.Fatalf("group %s unmatched", g.Name)
		}
	}
	// Names to answer first, then the import.
	wantError(t, a.call("POST", "/v1/shares/import", tokAdmin, jsonOf(t, map[string]any{"share": share})), 409, "import_decisions_pending")
	var res api.ShareImportResult
	a.jsonCall("POST", "/v1/shares/import", tokAdmin, map[string]any{"share": share, "resolutions": newAnswers(t, a, tokAdmin, share)}, 201, &res)
	if res.RoutineId == nil || res.ExerciseId != nil {
		t.Fatalf("result = %+v", res)
	}
	want := scrubbed(t, a, tokMember, "/v1/routines/"+rid)
	got := scrubbed(t, a, tokAdmin, "/v1/routines/"+*res.RoutineId)
	if !reflect.DeepEqual(want, got) {
		w, _ := json.MarshalIndent(want, "", " ")
		g, _ := json.MarshalIndent(got, "", " ")
		t.Fatalf("plans differ\nwant %s\ngot %s", w, g)
	}
	// The exercise came with its notes and variations.
	var list api.ExerciseList
	a.jsonCall("GET", "/v1/exercises", tokAdmin, nil, 200, &list)
	if len(list.Items) != 6 {
		t.Fatalf("exercises = %d", len(list.Items))
	}

	// The import is listed as a share and undo removes everything it made.
	var imps api.ImportList
	a.jsonCall("GET", "/v1/imports", tokAdmin, nil, 200, &imps)
	if len(imps.Items) != 1 || imps.Items[0].Format != "share" || imps.Items[0].FileName != "Shared routine · Push A" || imps.Items[0].Status != "imported" {
		t.Fatalf("imports = %+v", imps.Items)
	}
	var pv api.ImportUndoPreview
	a.jsonCall("GET", "/v1/imports/"+res.ImportId+"/undo-preview", tokAdmin, nil, 200, &pv)
	if len(pv.Routines) != 1 || len(pv.Exercises) != 6 {
		t.Fatalf("undo preview = %+v", pv)
	}
	a.jsonCall("POST", "/v1/imports/"+res.ImportId+"/undo", tokAdmin, nil, 200, nil)
	wantError(t, a.call("GET", "/v1/routines/"+*res.RoutineId, tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	a.jsonCall("GET", "/v1/exercises", tokAdmin, nil, 200, &list)
	if len(list.Items) != 0 {
		t.Fatalf("exercises after undo = %d", len(list.Items))
	}
	// The sender is untouched.
	if !reflect.DeepEqual(want, scrubbed(t, a, tokMember, "/v1/routines/"+rid)) {
		t.Fatal("the sender's plan changed")
	}
}

func TestShareKeepsTheRecipientsOwnTarget(t *testing.T) {
	a := newTestAPI(t)
	rid := shareFixture(t, a)
	share := shareBody(t, a, tokMember, "/v1/routines/"+rid+"/share")
	// The recipient already has Bench Press 3 x 10 at a different weight, and a routine named Push A.
	bench := newExercise(t, a, tokAdmin, "bench press", nil)
	var mine api.Variant
	a.jsonCall("POST", "/v1/variants", tokAdmin, map[string]any{"variation_id": bench.Variations[0].Id, "style": "straight", "sets": 3, "reps": 10, "target_weight": 15500}, 201, &mine)
	a.jsonCall("POST", "/v1/routines", tokAdmin, map[string]any{"name": "push a", "items": []any{map[string]any{"variant_id": mine.Id}}}, 201, nil)

	var rv api.ShareReview
	a.jsonCall("POST", "/v1/shares/preview", tokAdmin, share, 200, &rv)
	if !rv.RoutineNameTaken || rv.RoutineName != "Push A (shared)" {
		t.Fatalf("name = %q taken=%v", rv.RoutineName, rv.RoutineNameTaken)
	}
	// The file's Standard and Incline have no match in the recipient's
	// unnamed only variation until it is mapped, and adding Incline then
	// needs a name for it.
	var found bool
	for _, v := range rv.Variants {
		if v.Exercise == "Bench Press" && v.Variation.IsSpecified() && !v.Variation.IsNull() && v.Variation.MustGet() == "Standard" {
			found = true
			if v.Status != "new" || v.Label != "3x10" {
				t.Fatalf("variant review = %+v", v)
			}
		}
	}
	if !found {
		t.Fatal("no Bench Press variant in the review")
	}
	answers := []any{}
	for _, n := range rv.Names {
		if n.Kind == "new" {
			answers = append(answers, map[string]any{"name": n.Name, "action": "new"})
		}
	}
	vmap := []any{map[string]any{"exercise": "Bench Press", "variation": "Standard", "variation_id": bench.Variations[0].Id}}
	wantError(t, a.call("POST", "/v1/shares/import", tokAdmin, jsonOf(t, map[string]any{"share": share, "resolutions": answers, "variation_map": vmap})),
		400, "variation_name_required")
	answers = append(answers, map[string]any{"name": "Bench Press", "action": "same", "existing_variation_name": "Flat"})
	var res api.ShareImportResult
	a.jsonCall("POST", "/v1/shares/import", tokAdmin, map[string]any{"share": share, "resolutions": answers, "variation_map": vmap}, 201, &res)
	var be api.Exercise
	a.jsonCall("GET", "/v1/exercises/"+bench.Id, tokAdmin, nil, 200, &be)
	if len(be.Variations) != 2 || be.Variations[0].Name.MustGet() != "Flat" || be.Variations[1].Name.MustGet() != "Incline" {
		t.Fatalf("bench = %+v", be.Variations)
	}
	var v api.Variant
	a.jsonCall("GET", "/v1/variants/"+mine.Id, tokAdmin, nil, 200, &v)
	if v.TargetWeight.MustGet() != 15500 {
		t.Fatalf("recipient target = %v", v.TargetWeight)
	}
	var r api.RoutineDetail
	a.jsonCall("GET", "/v1/routines/"+*res.RoutineId, tokAdmin, nil, 200, &r)
	if r.Name != "Push A (shared)" || r.Items[0].Variant.MustGet().Id != mine.Id {
		t.Fatalf("routine = %+v", r)
	}
	// Undo keeps what was there before.
	a.jsonCall("POST", "/v1/imports/"+res.ImportId+"/undo", tokAdmin, nil, 200, nil)
	a.jsonCall("GET", "/v1/variants/"+mine.Id, tokAdmin, nil, 200, &v)
}

func TestShareWithoutWeightsAsksForTargets(t *testing.T) {
	a := newTestAPI(t)
	rid := shareFixture(t, a)
	share := shareBody(t, a, tokMember, "/v1/routines/"+rid+"/share?weights=false")
	if share["includes_weights"] != false {
		t.Fatal("weights not left out")
	}
	raw, _ := json.Marshal(share)
	for _, w := range []string{"13500", "11500", "2500", "5000"} {
		if strings.Contains(string(raw), w) {
			t.Fatalf("a weight (%s) is in the file: %s", w, raw)
		}
	}
	if !strings.Contains(string(raw), `"target_seconds":60`) {
		t.Fatal("the timed target was dropped")
	}
	answers := newAnswers(t, a, tokAdmin, share)
	rec := a.call("POST", "/v1/shares/import", tokAdmin, jsonOf(t, map[string]any{"share": share, "resolutions": answers}))
	wantError(t, rec, 409, "share_targets_pending")
	var e api.Error
	json.Unmarshal(rec.Body.Bytes(), &e)
	// Every weighted variant, but not the timed one.
	if e.Error.Details == nil || len(*e.Error.Details) != 8-1 {
		t.Fatalf("details = %+v", e.Error.Details)
	}
	// Nothing was created by the failed import.
	var list api.ExerciseList
	a.jsonCall("GET", "/v1/exercises", tokAdmin, nil, 200, &list)
	var imps api.ImportList
	a.jsonCall("GET", "/v1/imports", tokAdmin, nil, 200, &imps)
	if len(list.Items) != 0 || len(imps.Items) != 0 {
		t.Fatalf("left behind: %d exercises, %d imports", len(list.Items), len(imps.Items))
	}
	var targets []any
	for _, d := range *e.Error.Details {
		ref := d.Issue
		tg := map[string]any{"ref": ref, "target_weight": 4500}
		// The drop variant needs a weight per step.
		for _, ex := range share["exercises"].([]any) {
			for _, va := range ex.(map[string]any)["variations"].([]any) {
				for _, v := range va.(map[string]any)["variants"].([]any) {
					vm := v.(map[string]any)
					if vm["ref"] == ref && vm["style"] == "drop" {
						tg = map[string]any{"ref": ref, "step_weights": []int{3000, 2000, 1000}}
					}
				}
			}
		}
		targets = append(targets, tg)
	}
	var res api.ShareImportResult
	a.jsonCall("POST", "/v1/shares/import", tokAdmin, map[string]any{"share": share, "resolutions": answers, "targets": targets}, 201, &res)
	var r api.RoutineDetail
	a.jsonCall("GET", "/v1/routines/"+*res.RoutineId, tokAdmin, nil, 200, &r)
	if r.Items[0].Variant.MustGet().TargetWeight.MustGet() != 4500 || r.Items[3].Variant.MustGet().TargetSeconds.MustGet() != 60 {
		t.Fatalf("targets = %+v", r.Items)
	}
}

func TestShareExerciseAndMuscleGroups(t *testing.T) {
	a := newTestAPI(t)
	rid := shareFixture(t, a)
	_ = rid
	var list api.ExerciseList
	a.jsonCall("GET", "/v1/exercises", tokMember, nil, 200, &list)
	var benchID string
	for _, e := range list.Items {
		if e.Name == "Bench Press" {
			benchID = e.Id
		}
	}
	// Archived variations and the superset variants stay out of an exercise share.
	share := shareBody(t, a, tokMember, "/v1/exercises/"+benchID+"/share")
	if share["kind"] != "exercise" || share["routine"] != nil || len(share["supersets"].([]any)) != 0 || len(share["exercises"].([]any)) != 1 {
		t.Fatalf("share = %v", share)
	}
	// A group the recipient doesn't have is a question.
	share["exercises"].([]any)[0].(map[string]any)["muscle_groups"] = []any{"Forearms"}
	var rv api.ShareReview
	a.jsonCall("POST", "/v1/shares/preview", tokAdmin, share, 200, &rv)
	var unmatched int
	for _, g := range rv.Groups {
		if g.Match.IsNull() {
			unmatched++
		}
	}
	if unmatched != 1 {
		t.Fatalf("groups = %+v", rv.Groups)
	}
	answers := []any{map[string]any{"name": "Bench Press", "action": "new"}}
	rec := a.call("POST", "/v1/shares/import", tokAdmin, jsonOf(t, map[string]any{"share": share, "resolutions": answers}))
	wantError(t, rec, 409, "share_groups_pending")
	var res api.ShareImportResult
	a.jsonCall("POST", "/v1/shares/import", tokAdmin, map[string]any{"share": share, "resolutions": answers,
		"groups": []any{map[string]any{"name": "Forearms", "create": true}}}, 201, &res)
	if res.ExerciseId == nil || res.RoutineId != nil {
		t.Fatalf("result = %+v", res)
	}
	var ex api.Exercise
	a.jsonCall("GET", "/v1/exercises/"+*res.ExerciseId, tokAdmin, nil, 200, &ex)
	if ex.Name != "Bench Press" || len(ex.Variations) != 2 || ex.Variations[0].Notes.MustGet() != "Elbows tucked" {
		t.Fatalf("exercise = %+v", ex)
	}
	var groups api.MuscleGroupList
	a.jsonCall("GET", "/v1/muscle-groups", tokAdmin, nil, 200, &groups)
	var made bool
	for _, g := range groups.Items {
		made = made || g.Name == "Forearms"
	}
	if !made {
		t.Fatal("the group was not created")
	}
	// Importing again matches the exercise and variants: nothing new.
	var again api.ShareImportResult
	a.jsonCall("POST", "/v1/shares/import", tokAdmin, map[string]any{"share": share}, 201, &again)
	if *again.ExerciseId != *res.ExerciseId {
		t.Fatal("a second import made another exercise")
	}
}

func TestShareTenancy(t *testing.T) {
	a := newTestAPI(t)
	rid := shareFixture(t, a)
	wantError(t, a.call("GET", "/v1/routines/"+rid+"/share", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	wantError(t, a.call("GET", "/v1/exercises/1/share", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	wantError(t, a.call("GET", "/v1/workouts/1/share", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	wantError(t, a.call("GET", "/v1/routines/"+rid+"/share", "", ""), 401, api.ErrorErrorCodeUnauthenticated)
	wantError(t, a.call("POST", "/v1/shares/preview", "", "{}"), 401, api.ErrorErrorCodeUnauthenticated)
}

func TestWorkoutShareIsReadOnlyAndBecomesARoutine(t *testing.T) {
	a := newTestAPI(t)
	v, r := newRoutineWithVariant(t, a, tokMember, "Curl")
	extra := newExercise(t, a, tokMember, "Row", nil)
	var rowV api.Variant
	a.jsonCall("POST", "/v1/variants", tokMember, map[string]any{"variation_id": extra.Variations[0].Id, "style": "straight", "sets": 3, "reps": 10, "target_weight": 7000}, 201, &rowV)
	a.jsonCall("PUT", "/v1/routines/"+r.Id+"/items", tokMember, map[string]any{"items": []any{map[string]any{"variant_id": v.Id}, map[string]any{"variant_id": rowV.Id}}}, 200, &r)
	var w api.Workout
	a.jsonCall("POST", "/v1/workouts", tokMember, map[string]any{"routine_id": r.Id, "date": "2026-11-28"}, 201, &w)
	wantError(t, a.call("GET", "/v1/workouts/"+w.Id+"/share", tokMember, ""), 409, "workout_in_progress")
	// The first entry: heavier than planned. The second is skipped.
	a.jsonCall("POST", "/v1/workouts/"+w.Id+"/entries/"+w.Entries[0].Id+"/sets/expand", tokMember, map[string]any{"shorthand": "3x10 @115"}, 201, nil)
	a.jsonCall("POST", "/v1/workouts/"+w.Id+"/entries/"+w.Entries[0].Id+"/sets/expand", tokMember, map[string]any{"shorthand": "1x8 @135"}, 201, nil)
	a.jsonCall("POST", "/v1/workouts/"+w.Id+"/entries/"+w.Entries[1].Id+"/skip", tokMember, nil, 200, nil)
	a.jsonCall("POST", "/v1/workouts/"+w.Id+"/finish", tokMember, nil, 200, nil)

	share := shareBody(t, a, tokMember, "/v1/workouts/"+w.Id+"/share")
	wk := share["workout"].(map[string]any)
	if share["kind"] != "workout" || share["routine"] != nil || wk["date"] != "2026-11-28" || len(wk["entries"].([]any)) != 1 || len(share["exercises"].([]any)) != 1 {
		t.Fatalf("share = %v", share)
	}
	if _, has := wk["started_at"]; has {
		t.Fatal("times are shared")
	}
	answers := newAnswers(t, a, tokAdmin, share)
	// A workout is never written to the recipient's history, and needs save_as_routine.
	wantError(t, a.call("POST", "/v1/shares/import", tokAdmin, jsonOf(t, map[string]any{"share": share, "resolutions": answers})), 400, api.ErrorErrorCodeInvalidRequest)
	var res api.ShareImportResult
	a.jsonCall("POST", "/v1/shares/import", tokAdmin, map[string]any{"share": share, "resolutions": answers, "save_as_routine": true, "routine_name": "Saved"}, 201, &res)
	var rr api.RoutineDetail
	a.jsonCall("GET", "/v1/routines/"+*res.RoutineId, tokAdmin, nil, 200, &rr)
	// The target is the heaviest logged weight (135), not the sender's plan (95).
	if rr.Name != "Saved" || len(rr.Items) != 1 || rr.Items[0].Variant.MustGet().TargetWeight.MustGet() != 13500 {
		t.Fatalf("routine = %+v", rr)
	}
	var page api.WorkoutPage
	a.jsonCall("GET", "/v1/workouts", tokAdmin, nil, 200, &page)
	var cur api.CurrentWorkout
	a.jsonCall("GET", "/v1/workouts/current", tokAdmin, nil, 200, &cur)
	if len(page.Items) != 0 || !cur.Workout.IsNull() {
		t.Fatalf("a workout was written: %+v", page.Items)
	}
	// Undo takes the routine and the exercise away.
	a.jsonCall("POST", "/v1/imports/"+res.ImportId+"/undo", tokAdmin, nil, 200, nil)
	wantError(t, a.call("GET", "/v1/routines/"+*res.RoutineId, tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
}

func TestShareValidation(t *testing.T) {
	a := newTestAPI(t)
	rid := shareFixture(t, a)
	// base returns a fresh copy of the routine's share, for a case to break.
	base := func() map[string]any { return shareBody(t, a, tokMember, "/v1/routines/"+rid+"/share") }
	// variantOf returns the first variant in the share m with this style. It
	// fails the test when there is none.
	variantOf := func(m map[string]any, style string) map[string]any {
		for _, ex := range m["exercises"].([]any) {
			for _, va := range ex.(map[string]any)["variations"].([]any) {
				for _, v := range va.(map[string]any)["variants"].([]any) {
					if v.(map[string]any)["style"] == style {
						return v.(map[string]any)
					}
				}
			}
		}
		t.Fatal("no " + style)
		return nil
	}
	// exOf returns the exercise called name in the share m. It fails the test
	// when there is none.
	exOf := func(m map[string]any, name string) map[string]any {
		for _, ex := range m["exercises"].([]any) {
			if ex.(map[string]any)["name"] == name {
				return ex.(map[string]any)
			}
		}
		t.Fatal("no " + name)
		return nil
	}
	cases := []struct {
		name  string
		edit  func(m map[string]any)
		field string
	}{
		{"wrong format", func(m map[string]any) { m["format"] = "other" }, "format"},
		{"newer version", func(m map[string]any) { m["version"] = 3 }, "version"},
		{"no muscle groups", func(m map[string]any) { exOf(m, "Dip")["muscle_groups"] = []any{} }, "exercises[2].muscle_groups"},
		{"unnamed beside another", func(m map[string]any) {
			exOf(m, "Bench Press")["variations"].([]any)[1].(map[string]any)["name"] = nil
		}, "exercises[0].variations[1].name"},
		{"bad kind", func(m map[string]any) { m["kind"] = "team" }, "kind"},
		{"library with supersets", func(m map[string]any) { m["kind"] = "library"; m["routine"] = nil }, "supersets"},
		{"no exercises", func(m map[string]any) { m["exercises"] = []any{} }, "exercises"},
		{"negative weight", func(m map[string]any) { variantOf(m, "straight")["target_weight"] = -5 }, "target_weight"},
		{"one drop step", func(m map[string]any) {
			v := variantOf(m, "drop")
			v["steps"] = v["steps"].([]any)[:1]
		}, "steps"},
		{"drop on a timed exercise", func(m map[string]any) {
			e := exOf(m, "Plank")
			v := e["variations"].([]any)[0].(map[string]any)["variants"].([]any)[0].(map[string]any)
			v["style"] = "drop"
			v["steps"] = []any{map[string]any{"reps": 5, "to_failure": false, "target_weight": 1}, map[string]any{"reps": 4, "to_failure": false, "target_weight": 1}}
			v["target_seconds"] = nil
		}, "style"},
		{"timed with a weight", func(m map[string]any) {
			exOf(m, "Plank")["variations"].([]any)[0].(map[string]any)["variants"].([]any)[0].(map[string]any)["target_weight"] = 100
		}, "target_weight"},
		{"assisted and timed", func(m map[string]any) {
			exOf(m, "Plank")["variations"].([]any)[0].(map[string]any)["load"] = "assisted"
		}, "load"},
		{"unknown routine item", func(m map[string]any) { m["routine"].(map[string]any)["items"] = []any{"nope"} }, "routine.items[0]"},
		{"no routine items", func(m map[string]any) { m["routine"].(map[string]any)["items"] = []any{} }, "routine.items"},
		{"superset member as an item", func(m map[string]any) {
			m["routine"].(map[string]any)["items"] = []any{m["supersets"].([]any)[0].(map[string]any)["members"].([]any)[0]}
		}, "routine.items[0]"},
		{"superset member missing", func(m map[string]any) { m["supersets"].([]any)[0].(map[string]any)["members"] = []any{"v1", "zz"} }, "supersets[0].members[1]"},
		{"superset too small", func(m map[string]any) { m["supersets"].([]any)[0].(map[string]any)["members"] = []any{"v1"} }, "supersets[0].members"},
		{"duplicate ref", func(m map[string]any) {
			vs := exOf(m, "Bench Press")["variations"].([]any)[0].(map[string]any)["variants"].([]any)
			vs[0].(map[string]any)["ref"] = "v2"
			exOf(m, "Dip")["variations"].([]any)[0].(map[string]any)["variants"].([]any)[0].(map[string]any)["ref"] = "v2"
		}, "ref"},
		{"weight with weights off", func(m map[string]any) { m["includes_weights"] = false }, "target_weight"},
		{"missing weight", func(m map[string]any) { variantOf(m, "straight")["target_weight"] = nil }, "target_weight"},
		{"workout set on routine", func(m map[string]any) { m["workout"] = map[string]any{} }, "workout"},
		{"routine kind without routine", func(m map[string]any) { m["routine"] = nil }, "routine"},
		{"too many exercises", func(m map[string]any) {
			e := m["exercises"].([]any)
			for i := 0; len(e) <= 200; i++ {
				c := map[string]any{"name": "X" + strings.Repeat("a", i%5) + string(rune('A'+i%26)) + string(rune('a'+i/26)), "muscle_groups": []any{"Legs"},
					"variations": []any{map[string]any{"name": nil, "tracking": "weight_reps", "load": "weighted", "notes": nil, "extra_groups": []any{}, "variants": []any{}}}}
				e = append(e, c)
			}
			m["exercises"] = e
		}, "exercises"},
	}
	for _, c := range cases {
		m := base()
		c.edit(m)
		for _, path := range []string{"/v1/shares/preview", "/v1/shares/import"} {
			rec := a.call("POST", path, tokAdmin, jsonOf(t, map[string]any{"share": m}))
			if path == "/v1/shares/preview" {
				rec = a.call("POST", path, tokAdmin, jsonOf(t, m))
			}
			if rec.Code != 400 {
				t.Fatalf("%s %s = %d %s", c.name, path, rec.Code, rec.Body)
			}
			var e api.Error
			json.Unmarshal(rec.Body.Bytes(), &e)
			if e.Error.Code != "invalid_share" || e.Error.Details == nil || len(*e.Error.Details) == 0 || !strings.Contains((*e.Error.Details)[0].Field, c.field) {
				t.Fatalf("%s %s = %s, want invalid_share at %s", c.name, path, rec.Body, c.field)
			}
		}
	}
	// A body over 1 MB is refused before it is read.
	big := base()
	big["pad"] = strings.Repeat("x", 1<<20)
	if rec := a.call("POST", "/v1/shares/preview", tokAdmin, jsonOf(t, big)); rec.Code != 413 {
		t.Fatalf("big body = %d", rec.Code)
	}
}

// A share's contents (names, notes, weights) and the caller's token never
// reach the logs, through build, preview, import and a rejected file.
func TestShareContentsNeverReachLogs(t *testing.T) {
	var logs bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })

	a := newTestAPI(t)
	e := newExercise(t, a, tokMember, "Qzmarker Press", map[string]any{"notes": "Vxnote"})
	var v api.Variant
	a.jsonCall("POST", "/v1/variants", tokMember, map[string]any{"variation_id": e.Variations[0].Id, "style": "straight", "sets": 3, "reps": 10, "target_weight": 98750}, 201, &v)
	var r api.RoutineDetail
	a.jsonCall("POST", "/v1/routines", tokMember, map[string]any{"name": "Wkroutine", "items": []any{map[string]any{"variant_id": v.Id}}}, 201, &r)
	share := shareBody(t, a, tokMember, "/v1/routines/"+r.Id+"/share")
	a.jsonCall("POST", "/v1/shares/preview", tokAdmin, share, 200, nil)
	a.jsonCall("POST", "/v1/shares/import", tokAdmin, map[string]any{"share": share, "resolutions": newAnswers(t, a, tokAdmin, share)}, 201, nil)
	share["version"] = 9
	wantError(t, a.call("POST", "/v1/shares/preview", tokAdmin, jsonOf(t, share)), 400, "invalid_share")
	for _, m := range []string{"Qzmarker", "Vxnote", "98750", "Wkroutine", tokMember, tokAdmin} {
		if bytes.Contains(logs.Bytes(), []byte(m)) {
			t.Fatalf("logs contain %q: %s", m, logs.String())
		}
	}
}

// A version 1 file still imports: the exercise's tracking, load and notes
// move onto its variations, its groups become equal groups, a variation's own
// groups it lacks become extras, and an only variation named Standard is
// unnamed.
func TestShareVersion1Imports(t *testing.T) {
	a := newTestAPI(t)
	v1 := `{"format":"plate-pusher-share","version":1,"kind":"routine","shared_at":"2026-12-01T00:00:00Z","includes_weights":true,
	 "exercises":[
	  {"name":"Dip","tracking":"weight_reps","load":"bodyweight","primary_group":"Chest","secondary_groups":["Arms"],"notes":"Lean in",
	   "variations":[{"name":"Standard","notes":null,"primary_group":null,"secondary_groups":[],
	     "variants":[{"ref":"v1","style":"straight","sets":3,"reps":8,"steps":[],"to_failure":false,"target_weight":2500,"target_seconds":null}]}]},
	  {"name":"Curl","tracking":"weight_reps","load":"weighted","primary_group":"Arms","secondary_groups":[],"notes":"Elbows in",
	   "variations":[
	    {"name":"Standard","notes":null,"primary_group":null,"secondary_groups":[],
	     "variants":[{"ref":"v2","style":"straight","sets":3,"reps":10,"steps":[],"to_failure":false,"target_weight":3000,"target_seconds":null}]},
	    {"name":"Incline","notes":"Lie back","primary_group":"Arms","secondary_groups":["Shoulders"],
	     "variants":[{"ref":"v3","style":"straight","sets":3,"reps":12,"steps":[],"to_failure":false,"target_weight":2000,"target_seconds":null}]}]}],
	 "supersets":[],"routine":{"name":"Old","notes":null,"items":["v1","v2","v3"]},"workout":null}`
	var share map[string]any
	if err := json.Unmarshal([]byte(v1), &share); err != nil {
		t.Fatal(err)
	}
	var rv api.ShareReview
	a.jsonCall("POST", "/v1/shares/preview", tokMember, share, 200, &rv)
	if len(rv.Variants) != 3 || !rv.Variants[0].Variation.IsNull() || rv.Variants[2].Variation.MustGet() != "Incline" {
		t.Fatalf("review = %+v", rv.Variants)
	}
	var res api.ShareImportResult
	a.jsonCall("POST", "/v1/shares/import", tokMember, map[string]any{"share": share, "resolutions": newAnswers(t, a, tokMember, share)}, 201, &res)
	var groups api.MuscleGroupList
	a.jsonCall("GET", "/v1/muscle-groups", tokMember, nil, 200, &groups)
	gid := map[string]string{}
	for _, g := range groups.Items {
		gid[g.Name] = g.Id
	}
	var list api.ExerciseList
	a.jsonCall("GET", "/v1/exercises", tokMember, nil, 200, &list)
	by := map[string]api.Exercise{}
	for _, e := range list.Items {
		by[e.Name] = e
	}
	dip, curl := by["Dip"], by["Curl"]
	if len(dip.Variations) != 1 || !dip.Variations[0].Name.IsNull() || dip.Variations[0].Load != "bodyweight" || dip.Variations[0].Notes.MustGet() != "Lean in" ||
		!reflect.DeepEqual(dip.MuscleGroupIds, []string{gid["Chest"], gid["Arms"]}) {
		t.Fatalf("dip = %+v", dip)
	}
	if len(curl.Variations) != 2 || curl.Variations[0].Name.MustGet() != "Standard" || curl.Variations[0].Notes.MustGet() != "Elbows in" ||
		curl.Variations[1].Notes.MustGet() != "Elbows in\n\nLie back" || !reflect.DeepEqual(curl.Variations[1].ExtraMuscleGroupIds, []string{gid["Shoulders"]}) {
		t.Fatalf("curl = %+v", curl.Variations)
	}
	// What this server writes now is version 2, and it round-trips.
	out := shareBody(t, a, tokMember, "/v1/routines/"+*res.RoutineId+"/share")
	if out["version"] != float64(2) {
		t.Fatalf("version = %v", out["version"])
	}
	ex := out["exercises"].([]any)[0].(map[string]any)
	if _, has := ex["tracking"]; has || ex["muscle_groups"] == nil {
		t.Fatalf("exercise = %v", ex)
	}
	if va := ex["variations"].([]any)[0].(map[string]any); va["name"] != nil || va["load"] != "bodyweight" || va["notes"] != "Lean in" {
		t.Fatalf("variation = %v", va)
	}
	var again api.ShareImportResult
	a.jsonCall("POST", "/v1/shares/import", tokMember, map[string]any{"share": out, "routine_name": "Again"}, 201, &again)
	var pv api.ImportUndoPreview
	a.jsonCall("GET", "/v1/imports/"+again.ImportId+"/undo-preview", tokMember, nil, 200, &pv)
	if len(pv.Exercises) != 0 || len(pv.Variations) != 0 || len(pv.Variants) != 0 {
		t.Fatalf("round trip made new rows: %+v", pv)
	}
}

func TestLibraryShareRoundTrip(t *testing.T) {
	a := newTestAPI(t)
	shareFixture(t, a)
	old := newExercise(t, a, tokMember, "Old Lift", nil)
	a.jsonCall("POST", "/v1/exercises/"+old.Id+"/archive", tokMember, nil, 200, nil)
	newExercise(t, a, tokAdmin, "Admin Only", nil) // another user's library never leaks

	share := shareBody(t, a, tokMember, "/v1/shares/library")
	if share["kind"] != "library" || share["includes_weights"] != true || len(share["supersets"].([]any)) != 0 {
		t.Fatalf("share = %v", share)
	}
	var names []string
	for _, e := range share["exercises"].([]any) {
		names = append(names, e.(map[string]any)["name"].(string))
	}
	if got := strings.Join(names, ","); got != "Bench Press,Curl,Dip,Plank,Pull-up,Pushdown" {
		t.Fatalf("exercises = %s", got)
	}

	var rv api.ShareReview
	a.jsonCall("POST", "/v1/shares/preview", tokAdmin, share, 200, &rv)
	if rv.Kind != "library" || rv.Name != "All exercises" || rv.Counts.Exercises != 6 {
		t.Fatalf("review = %+v", rv)
	}
	var res api.ShareImportResult
	a.jsonCall("POST", "/v1/shares/import", tokAdmin, map[string]any{"share": share, "resolutions": newAnswers(t, a, tokAdmin, share)}, 201, &res)
	if res.RoutineId != nil || res.ExerciseId != nil {
		t.Fatalf("result = %+v", res)
	}
	// The recipient's library, shared back out, equals the sender's
	// (Admin Only is theirs and sorts first).
	back := shareBody(t, a, tokAdmin, "/v1/shares/library")
	back["exercises"] = back["exercises"].([]any)[1:]
	delete(share, "shared_at")
	delete(back, "shared_at")
	sj, _ := json.Marshal(share)
	bj, _ := json.Marshal(back)
	if string(sj) != string(bj) {
		t.Fatalf("libraries differ\nsent %s\ngot  %s", sj, bj)
	}
}

func TestShareSkipVariations(t *testing.T) {
	a := newTestAPI(t)
	rid := shareFixture(t, a)
	share := shareBody(t, a, tokMember, "/v1/shares/library")
	// The recipient has Bench Press 3 x 10 on its unnamed only variation.
	bench := newExercise(t, a, tokAdmin, "Bench Press", nil)
	var mine api.Variant
	a.jsonCall("POST", "/v1/variants", tokAdmin, map[string]any{"variation_id": bench.Variations[0].Id, "style": "straight", "sets": 3, "reps": 10, "target_weight": 15500}, 201, &mine)

	skip := []any{
		map[string]any{"exercise": "bench press", "variation": "Standard"}, // only Incline joins their Bench Press
		map[string]any{"exercise": "Plank", "variation": nil},              // the whole exercise
	}
	answers := []any{map[string]any{"name": "Bench Press", "action": "same", "existing_variation_name": "Flat"}}
	for _, n := range []string{"Curl", "Dip", "Pull-up", "Pushdown"} {
		answers = append(answers, map[string]any{"name": n, "action": "new"})
	}
	var res api.ShareImportResult
	a.jsonCall("POST", "/v1/shares/import", tokAdmin, map[string]any{"share": share, "resolutions": answers, "skip_variations": skip}, 201, &res)

	var be api.Exercise
	a.jsonCall("GET", "/v1/exercises/"+bench.Id, tokAdmin, nil, 200, &be)
	if len(be.Variations) != 2 || be.Variations[0].Name.MustGet() != "Flat" || be.Variations[1].Name.MustGet() != "Incline" {
		t.Fatalf("bench = %+v", be.Variations)
	}
	var v api.Variant
	a.jsonCall("GET", "/v1/variants/"+mine.Id, tokAdmin, nil, 200, &v)
	if v.TargetWeight.MustGet() != 15500 {
		t.Fatalf("recipient target = %v", v.TargetWeight)
	}
	var list api.ExerciseList
	a.jsonCall("GET", "/v1/exercises", tokAdmin, nil, 200, &list)
	for _, e := range list.Items {
		if e.Name == "Plank" {
			t.Fatal("skipped Plank was imported")
		}
	}
	if len(list.Items) != 5 {
		t.Fatalf("exercises = %d", len(list.Items))
	}

	// Skipping is only for exercise and library shares, and only what's in the file.
	routine := shareBody(t, a, tokMember, "/v1/routines/"+rid+"/share")
	wantError(t, a.call("POST", "/v1/shares/import", tokAdmin, jsonOf(t, map[string]any{"share": routine, "skip_variations": skip})), 400, "invalid_request")
	wantError(t, a.call("POST", "/v1/shares/import", tokAdmin, jsonOf(t, map[string]any{"share": share,
		"skip_variations": []any{map[string]any{"exercise": "Plank", "variation": "Nope"}}})), 400, "invalid_request")
}
