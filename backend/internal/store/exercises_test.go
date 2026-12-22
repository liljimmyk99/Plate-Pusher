package store

import (
	"context"
	"errors"
	"slices"
	"testing"
)

// groupIDs returns the ids of the muscle groups of userID in h by name,
// deprecated ones included. An error fails t.
func groupIDs(t *testing.T, h *testDBHandle, userID int64) map[string]int64 {
	t.Helper()
	gs, err := ListMuscleGroups(context.Background(), h.db, userID, true)
	if err != nil {
		t.Fatal(err)
	}
	out := map[string]int64{}
	for _, g := range gs {
		out[g.Name] = g.ID
	}
	return out
}

// mustExercise creates the exercise n for userID in h and returns it. An error
// fails t.
func mustExercise(t *testing.T, h *testDBHandle, userID int64, n NewExercise) Exercise {
	t.Helper()
	e, err := CreateExercise(context.Background(), h.db, userID, n)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func TestCreateExerciseGetsUnnamedVariationAndGroups(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	notes := "  Elbows in\nSlow down "
	e := mustExercise(t, h, u, NewExercise{Name: " Bicep Curl ", GroupIDs: []int64{g["Arms"], g["Shoulders"]}, Notes: &notes,
		Load: LoadBodyweight, ExtraGroupIDs: []int64{g["Back"], g["Arms"]}})
	if e.Name != "Bicep Curl" || !slices.Equal(e.GroupIDs, []int64{g["Shoulders"], g["Arms"]}) || len(e.Variations) != 1 {
		t.Fatalf("exercise = %+v", e)
	}
	v := e.Variations[0]
	if v.Name != nil || v.ShownName != nil || v.DisplayName != "Bicep Curl" || v.ExerciseName != "Bicep Curl" ||
		v.Tracking != TrackingWeightReps || v.Load != LoadBodyweight || *v.Notes != "Elbows in\nSlow down" {
		t.Fatalf("variation = %+v", v)
	}
	// Arms is already on the exercise, so only Back is an extra.
	if !slices.Equal(v.ExtraGroupIDs, []int64{g["Back"]}) || len(v.EffectiveGroupIDs) != 3 {
		t.Fatalf("groups = %v %v", v.ExtraGroupIDs, v.EffectiveGroupIDs)
	}
	_, err := CreateExercise(ctx, h.db, u, NewExercise{Name: "bicep curl", GroupIDs: []int64{g["Arms"]}})
	wantRule(t, err, "exercise_exists")
	_, err = CreateExercise(ctx, h.db, u, NewExercise{Name: "X"})
	wantRule(t, err, "muscle_groups_required")
	_, err = CreateExercise(ctx, h.db, u, NewExercise{Name: "X", GroupIDs: []int64{g["Arms"], g["Arms"]}})
	wantInvalid(t, err)
	_, err = CreateExercise(ctx, h.db, u, NewExercise{Name: "X", GroupIDs: []int64{g["Arms"]}, Tracking: "distance"})
	wantInvalid(t, err)
	_, err = CreateExercise(ctx, h.db, u, NewExercise{Name: "X", GroupIDs: []int64{g["Arms"]}, Load: "heavy"})
	wantInvalid(t, err)
}

func TestSecondVariationNamesBoth(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	e := mustExercise(t, h, u, NewExercise{Name: "Curl", GroupIDs: []int64{g["Arms"]}})
	first := e.Variations[0].ID
	_, err := CreateVariation(ctx, h.db, u, e.ID, NewVariation{Name: "Seated"})
	wantRule(t, err, "variation_name_required")
	_, err = CreateVariation(ctx, h.db, u, e.ID, NewVariation{ExistingName: "Standing"})
	wantRule(t, err, "variation_name_required")
	_, err = CreateVariation(ctx, h.db, u, e.ID, NewVariation{Name: "Seated", ExistingName: "seated"})
	wantRule(t, err, "variation_exists")
	// Nothing was half done.
	if v, _ := GetVariation(ctx, h.db, u, first); v.Name != nil {
		t.Fatalf("first named by a refused request: %+v", v)
	}
	seated, err := CreateVariation(ctx, h.db, u, e.ID, NewVariation{Name: "Seated", ExistingName: "Standing", Load: LoadAssisted})
	if err != nil || *seated.Name != "Seated" || seated.Load != LoadAssisted || seated.DisplayName != "Curl · Seated" || *seated.ShownName != "Seated" {
		t.Fatalf("second = %+v, %v", seated, err)
	}
	if v, _ := GetVariation(ctx, h.db, u, first); *v.Name != "Standing" || v.DisplayName != "Curl · Standing" || v.Load != LoadWeighted {
		t.Fatalf("first = %+v", v)
	}
	// A third needs only its own name; names are unique ignoring case.
	_, err = CreateVariation(ctx, h.db, u, e.ID, NewVariation{Name: "SEATED"})
	wantRule(t, err, "variation_exists")
	// Clearing a name is refused beside another variation.
	_, err = UpdateVariation(ctx, h.db, u, first, VariationPatch{NameSet: true})
	wantRule(t, err, "variation_name_required")
	// Archiving down to one hides the survivor's name; nothing is rewritten.
	if _, err := SetVariationArchived(ctx, h.db, u, seated.ID, true); err != nil {
		t.Fatal(err)
	}
	v, _ := GetVariation(ctx, h.db, u, first)
	if *v.Name != "Standing" || v.ShownName != nil || v.DisplayName != "Curl" {
		t.Fatalf("after archive = %+v", v)
	}
	// Deleting down to one allows clearing the name.
	if err := DeleteVariation(ctx, h.db, u, seated.ID); err != nil {
		t.Fatal(err)
	}
	if v, err := UpdateVariation(ctx, h.db, u, first, VariationPatch{NameSet: true}); err != nil || v.Name != nil {
		t.Fatalf("clear = %+v, %v", v, err)
	}
}

func TestVariationLoadAndTrackingLocks(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	e := mustExercise(t, h, u, NewExercise{Name: "Dips", GroupIDs: []int64{g["Chest"]}, Load: LoadBodyweight})
	weighted := e.Variations[0].ID
	assisted, err := CreateVariation(ctx, h.db, u, e.ID, NewVariation{Name: "Machine", ExistingName: "Weighted", Load: LoadAssisted})
	if err != nil || assisted.Load != LoadAssisted {
		t.Fatalf("assisted = %+v, %v", assisted, err)
	}
	v := mustExec(t, h.db, `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, reps, scheme_key) VALUES (?, ?, ?, 'straight', 3, 10, '3x10')`,
		u, e.ID, weighted)
	w := mustExec(t, h.db, `INSERT INTO workouts (user_id, date) VALUES (?, '2026-11-02')`, u)
	mustExec(t, h.db, `INSERT INTO workout_entries (workout_id, user_id, position, variant_id) VALUES (?, ?, 1, ?)`, w, u, v)
	lw, dur := LoadWeighted, TrackingDuration
	_, err = UpdateVariation(ctx, h.db, u, weighted, VariationPatch{Load: &lw})
	wantRule(t, err, "load_locked")
	_, err = UpdateVariation(ctx, h.db, u, weighted, VariationPatch{Tracking: &dur})
	wantRule(t, err, "tracking_locked")
	// The other variation has no history, so it can still change.
	if got, err := UpdateVariation(ctx, h.db, u, assisted.ID, VariationPatch{Load: &lw, Tracking: &dur}); err != nil || got.Load != lw || got.Tracking != dur {
		t.Fatalf("unlocked = %+v, %v", got, err)
	}
}

func TestVariationExtraGroups(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	e := mustExercise(t, h, u, NewExercise{Name: "Pullover", GroupIDs: []int64{g["Chest"], g["Back"]}})
	vid := e.Variations[0].ID
	v, err := UpdateVariation(ctx, h.db, u, vid, VariationPatch{ExtrasSet: true, Extras: []int64{g["Shoulders"], g["Chest"]}})
	if err != nil || !slices.Equal(v.ExtraGroupIDs, []int64{g["Shoulders"]}) || len(v.EffectiveGroupIDs) != 3 {
		t.Fatalf("extras = %+v, %v", v, err)
	}
	// Clearing the extras never removes the exercise's groups.
	if v, err = UpdateVariation(ctx, h.db, u, vid, VariationPatch{ExtrasSet: true}); err != nil || len(v.ExtraGroupIDs) != 0 ||
		!slices.Equal(v.EffectiveGroupIDs, []int64{g["Chest"], g["Back"]}) {
		t.Fatalf("cleared = %+v, %v", v, err)
	}
	_, err = UpdateVariation(ctx, h.db, u, vid, VariationPatch{ExtrasSet: true, Extras: []int64{g["Arms"], g["Arms"]}})
	wantInvalid(t, err)
	// The muscle-group filter uses effective groups.
	if _, err := UpdateVariation(ctx, h.db, u, vid, VariationPatch{ExtrasSet: true, Extras: []int64{g["Arms"]}}); err != nil {
		t.Fatal(err)
	}
	arms := g["Arms"]
	if es, err := ListExercises(ctx, h.db, u, ExerciseFilter{GroupID: &arms}); err != nil || len(es) != 1 {
		t.Fatalf("filter = %+v, %v", es, err)
	}
	// An exercise group given later stops being an extra.
	if _, err := UpdateExercise(ctx, h.db, u, e.ID, ExercisePatch{GroupIDs: &[]int64{g["Chest"], g["Arms"]}}); err != nil {
		t.Fatal(err)
	}
	if v, _ := GetVariation(ctx, h.db, u, vid); len(v.ExtraGroupIDs) != 0 || len(v.EffectiveGroupIDs) != 2 {
		t.Fatalf("after exercise groups = %+v", v)
	}
}

func TestDeprecatedGroupsCantBeNewlyChosenButStay(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	e := mustExercise(t, h, u, NewExercise{Name: "Run", GroupIDs: []int64{g["Cardio"]}, Tracking: TrackingDuration})
	if _, err := SetMuscleGroupDeprecated(ctx, h.db, u, g["Cardio"], true); err != nil {
		t.Fatal(err)
	}
	_, err := CreateExercise(ctx, h.db, u, NewExercise{Name: "Row", GroupIDs: []int64{g["Cardio"]}})
	wantInvalid(t, err)
	_, err = UpdateVariation(ctx, h.db, u, e.Variations[0].ID, VariationPatch{ExtrasSet: true, Extras: []int64{g["Cardio"]}})
	if err != nil {
		t.Fatalf("an exercise's own deprecated group = %v", err)
	}
	// The existing exercise keeps it, and can still be edited with it.
	e2, err := UpdateExercise(ctx, h.db, u, e.ID, ExercisePatch{GroupIDs: &[]int64{g["Cardio"], g["Legs"]}})
	if err != nil || !slices.Contains(e2.GroupIDs, g["Cardio"]) {
		t.Fatalf("update = %+v, %v", e2, err)
	}
	_, err = UpdateExercise(ctx, h.db, u, e.ID, ExercisePatch{GroupIDs: &[]int64{}})
	wantRule(t, err, "muscle_groups_required")
}

func TestListExercisesFilters(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	other := addTestUser(t, ctx, h, "two")
	g := groupIDs(t, h, u)
	mustExercise(t, h, u, NewExercise{Name: "Squat", GroupIDs: []int64{g["Legs"]}})
	press := mustExercise(t, h, u, NewExercise{Name: "Overhead Press", GroupIDs: []int64{g["Shoulders"], g["Arms"]}})
	curl := mustExercise(t, h, u, NewExercise{Name: "Curl", GroupIDs: []int64{g["Arms"]}})
	og := groupIDs(t, h, other)
	mustExercise(t, h, other, NewExercise{Name: "Theirs", GroupIDs: []int64{og["Arms"]}})
	if _, err := SetExerciseArchived(ctx, h.db, u, curl.ID, true); err != nil {
		t.Fatal(err)
	}
	// names returns the names of the exercises the filter f lists, in order.
	names := func(f ExerciseFilter) []string {
		es, err := ListExercises(ctx, h.db, u, f)
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, e := range es {
			out = append(out, e.Name)
		}
		return out
	}
	arms := g["Arms"]
	if got := names(ExerciseFilter{}); len(got) != 2 || got[0] != "Overhead Press" || got[1] != "Squat" {
		t.Fatalf("default = %v", got)
	}
	if got := names(ExerciseFilter{GroupID: &arms}); len(got) != 1 || got[0] != press.Name {
		t.Fatalf("arms (secondary match) = %v", got)
	}
	if got := names(ExerciseFilter{GroupID: &arms, IncludeArchived: true}); len(got) != 2 {
		t.Fatalf("arms with archived = %v", got)
	}
	if got := names(ExerciseFilter{Query: "PRESS"}); len(got) != 1 {
		t.Fatalf("query = %v", got)
	}
}

func TestUpdateExercise(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	e := mustExercise(t, h, u, NewExercise{Name: "Plank", GroupIDs: []int64{g["Arms"]}})
	name := "Front Plank"
	e, err := UpdateExercise(ctx, h.db, u, e.ID, ExercisePatch{Name: &name, GroupIDs: &[]int64{g["Legs"]}})
	if err != nil || e.Name != name || !slices.Equal(e.GroupIDs, []int64{g["Legs"]}) || e.Variations[0].DisplayName != name {
		t.Fatalf("update = %+v, %v", e, err)
	}
	mustExercise(t, h, u, NewExercise{Name: "Side Plank", GroupIDs: []int64{g["Arms"]}})
	taken := "side plank"
	_, err = UpdateExercise(ctx, h.db, u, e.ID, ExercisePatch{Name: &taken})
	wantRule(t, err, "exercise_exists")
}

// ptr returns a pointer to v.
func ptr[T any](v T) *T { return &v }

func TestDeleteExerciseRules(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	e := mustExercise(t, h, u, NewExercise{Name: "Curl", GroupIDs: []int64{g["Arms"]}})
	v := mustExec(t, h.db, `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, reps, scheme_key) VALUES (?, ?, ?, 'straight', 3, 10, '3x10')`,
		u, e.ID, e.Variations[0].ID)
	r := mustExec(t, h.db, `INSERT INTO routines (user_id, name) VALUES (?, 'R')`, u)
	mustExec(t, h.db, `INSERT INTO routine_items (routine_id, user_id, position, variant_id) VALUES (?, ?, 1, ?)`, r, u, v)
	wantRule(t, DeleteExercise(ctx, h.db, u, e.ID), "exercise_in_use")
	mustExec(t, h.db, `DELETE FROM routine_items`)
	if err := DeleteExercise(ctx, h.db, u, e.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := GetExercise(ctx, h.db, u, e.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("after delete = %v", err)
	}
}

func TestVariations(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	e := mustExercise(t, h, u, NewExercise{Name: "Curl", GroupIDs: []int64{g["Arms"]}})
	std := e.Variations[0]
	wantRule(t, DeleteVariation(ctx, h.db, u, std.ID), "last_variation")
	inc, err := CreateVariation(ctx, h.db, u, e.ID, NewVariation{Name: "Incline bench", ExistingName: "Standard"})
	if err != nil || inc.SortOrder != 2 {
		t.Fatalf("create = %+v, %v", inc, err)
	}
	_, err = CreateVariation(ctx, h.db, u, e.ID, NewVariation{Name: "INCLINE BENCH"})
	wantRule(t, err, "variation_exists")
	_, err = RenameVariation(ctx, h.db, u, inc.ID, "standard")
	wantRule(t, err, "variation_exists")
	if v, err := RenameVariation(ctx, h.db, u, std.ID, "Standing"); err != nil || *v.Name != "Standing" {
		t.Fatalf("rename = %+v, %v", v, err)
	}
	if err := ReorderVariations(ctx, h.db, u, e.ID, []int64{inc.ID, std.ID}); err != nil {
		t.Fatal(err)
	}
	e, _ = GetExercise(ctx, h.db, u, e.ID)
	if e.Variations[0].ID != inc.ID {
		t.Fatalf("order = %+v", e.Variations)
	}
	if v, err := SetVariationArchived(ctx, h.db, u, inc.ID, true); err != nil || !v.Archived {
		t.Fatalf("archive = %+v, %v", v, err)
	}
	// Used by a superset: can't delete.
	ss := mustExec(t, h.db, `INSERT INTO supersets (user_id) VALUES (?)`, u)
	mustExec(t, h.db, `INSERT INTO variants (user_id, exercise_id, variation_id, superset_id, style, sets, reps, scheme_key) VALUES (?, ?, ?, ?, 'straight', 3, 10, '3x10')`,
		u, e.ID, inc.ID, ss)
	wantRule(t, DeleteVariation(ctx, h.db, u, inc.ID), "variation_in_use")
	mustExec(t, h.db, `DELETE FROM supersets`)
	if err := DeleteVariation(ctx, h.db, u, inc.ID); err != nil {
		t.Fatal(err)
	}
}

func TestExerciseAndVariationTenancy(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	other := addTestUser(t, ctx, h, "two")
	og := groupIDs(t, h, other)
	theirs := mustExercise(t, h, other, NewExercise{Name: "Theirs", GroupIDs: []int64{og["Arms"]}})
	// nf fails the test unless err is ErrNotFound; what names the operation in
	// the message.
	nf := func(what string, err error) {
		t.Helper()
		if !errors.Is(err, ErrNotFound) {
			t.Fatalf("%s = %v", what, err)
		}
	}
	_, err := GetExercise(ctx, h.db, u, theirs.ID)
	nf("get", err)
	name := "Mine"
	_, err = UpdateExercise(ctx, h.db, u, theirs.ID, ExercisePatch{Name: &name})
	nf("update", err)
	_, err = SetExerciseArchived(ctx, h.db, u, theirs.ID, true)
	nf("archive", err)
	nf("delete", DeleteExercise(ctx, h.db, u, theirs.ID))
	_, err = CreateVariation(ctx, h.db, u, theirs.ID, NewVariation{Name: "X", ExistingName: "Y"})
	nf("create variation", err)
	_, err = UpdateVariation(ctx, h.db, u, theirs.Variations[0].ID, VariationPatch{ExtrasSet: true})
	nf("update variation", err)
	_, err = GetVariation(ctx, h.db, u, theirs.Variations[0].ID)
	nf("get variation", err)
	// Another user's muscle group can't be an extra.
	mine := mustExercise(t, h, u, NewExercise{Name: "Mine", GroupIDs: []int64{groupIDs(t, h, u)["Arms"]}})
	_, err = UpdateVariation(ctx, h.db, u, mine.Variations[0].ID, VariationPatch{ExtrasSet: true, Extras: []int64{og["Legs"]}})
	wantInvalid(t, err)
	if err := DeleteExercise(ctx, h.db, u, mine.ID); err != nil {
		t.Fatal(err)
	}
	_, err = RenameVariation(ctx, h.db, u, theirs.Variations[0].ID, "X")
	nf("rename variation", err)
	_, err = SetVariationArchived(ctx, h.db, u, theirs.Variations[0].ID, true)
	nf("archive variation", err)
	nf("delete variation", DeleteVariation(ctx, h.db, u, theirs.Variations[0].ID))
	nf("reorder variations", ReorderVariations(ctx, h.db, u, theirs.ID, []int64{theirs.Variations[0].ID}))
	// Another user's muscle group can't be chosen.
	_, err = CreateExercise(ctx, h.db, u, NewExercise{Name: "X", GroupIDs: []int64{og["Arms"]}})
	wantInvalid(t, err)
	if es, _ := ListExercises(ctx, h.db, u, ExerciseFilter{IncludeArchived: true}); len(es) != 0 {
		t.Fatalf("list sees %d", len(es))
	}
}
