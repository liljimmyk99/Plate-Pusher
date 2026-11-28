package store

import (
	"context"
	"errors"
	"testing"
)

// groupIDs returns the user's seeded groups by name.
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

func mustExercise(t *testing.T, h *testDBHandle, userID int64, n NewExercise) Exercise {
	t.Helper()
	e, err := CreateExercise(context.Background(), h.db, userID, n)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func TestCreateExerciseGetsStandardVariationAndGroups(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	notes := "  Elbows in\nSlow down "
	e := mustExercise(t, h, u, NewExercise{Name: " Bicep Curl ", PrimaryGroupID: g["Arms"], SecondaryGroupIDs: []int64{g["Shoulders"]}, Notes: &notes})
	if e.Name != "Bicep Curl" || e.Tracking != TrackingWeightReps || e.Load != LoadWeighted || *e.Notes != "Elbows in\nSlow down" {
		t.Fatalf("exercise = %+v", e)
	}
	if len(e.Variations) != 1 || e.Variations[0].Name != "Standard" {
		t.Fatalf("variations = %+v", e.Variations)
	}
	if e.PrimaryGroupID != g["Arms"] || len(e.SecondaryGroupIDs) != 1 || e.SecondaryGroupIDs[0] != g["Shoulders"] {
		t.Fatalf("groups = %d %v", e.PrimaryGroupID, e.SecondaryGroupIDs)
	}
	named := mustExercise(t, h, u, NewExercise{Name: "Dips", PrimaryGroupID: g["Chest"], Load: LoadBodyweight, FirstVariationName: "Parallel bars"})
	if named.Variations[0].Name != "Parallel bars" || named.Load != LoadBodyweight {
		t.Fatalf("named = %+v", named)
	}
	_, err := CreateExercise(ctx, h.db, u, NewExercise{Name: "bicep curl", PrimaryGroupID: g["Arms"]})
	wantRule(t, err, "exercise_exists")
	_, err = CreateExercise(ctx, h.db, u, NewExercise{Name: "X", PrimaryGroupID: g["Arms"], SecondaryGroupIDs: []int64{g["Arms"]}})
	wantInvalid(t, err)
	_, err = CreateExercise(ctx, h.db, u, NewExercise{Name: "X", PrimaryGroupID: g["Arms"], SecondaryGroupIDs: []int64{g["Legs"], g["Legs"]}})
	wantInvalid(t, err)
	_, err = CreateExercise(ctx, h.db, u, NewExercise{Name: "X", PrimaryGroupID: g["Arms"], Tracking: "distance"})
	wantInvalid(t, err)
	_, err = CreateExercise(ctx, h.db, u, NewExercise{Name: "X", PrimaryGroupID: g["Arms"], Load: "heavy"})
	wantInvalid(t, err)
}

func TestDeprecatedGroupsCantBeNewlyChosenButStay(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	e := mustExercise(t, h, u, NewExercise{Name: "Run", PrimaryGroupID: g["Cardio"], Tracking: TrackingDuration})
	if _, err := SetMuscleGroupDeprecated(ctx, h.db, u, g["Cardio"], true); err != nil {
		t.Fatal(err)
	}
	_, err := CreateExercise(ctx, h.db, u, NewExercise{Name: "Row", PrimaryGroupID: g["Cardio"]})
	wantInvalid(t, err)
	// The existing exercise keeps it, and can still be edited with it.
	sec := []int64{g["Legs"]}
	e2, err := UpdateExercise(ctx, h.db, u, e.ID, ExercisePatch{SecondaryGroupIDs: &sec})
	if err != nil || e2.PrimaryGroupID != g["Cardio"] {
		t.Fatalf("update = %+v, %v", e2, err)
	}
	_, err = UpdateExercise(ctx, h.db, u, e.ID, ExercisePatch{SecondaryGroupIDs: &[]int64{g["Legs"], g["Cardio"]}})
	wantInvalid(t, err) // the primary can't also be secondary
}

func TestListExercisesFilters(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	other := addTestUser(t, ctx, h, "two")
	g := groupIDs(t, h, u)
	mustExercise(t, h, u, NewExercise{Name: "Squat", PrimaryGroupID: g["Legs"]})
	press := mustExercise(t, h, u, NewExercise{Name: "Overhead Press", PrimaryGroupID: g["Shoulders"], SecondaryGroupIDs: []int64{g["Arms"]}})
	curl := mustExercise(t, h, u, NewExercise{Name: "Curl", PrimaryGroupID: g["Arms"]})
	og := groupIDs(t, h, other)
	mustExercise(t, h, other, NewExercise{Name: "Theirs", PrimaryGroupID: og["Arms"]})
	if _, err := SetExerciseArchived(ctx, h.db, u, curl.ID, true); err != nil {
		t.Fatal(err)
	}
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
	notes := "Brace"
	e := mustExercise(t, h, u, NewExercise{Name: "Plank", PrimaryGroupID: g["Arms"], Notes: &notes})
	name, load := "Front Plank", LoadBodyweight
	e, err := UpdateExercise(ctx, h.db, u, e.ID, ExercisePatch{Name: &name, Load: &load, NotesSet: true, PrimaryGroupID: ptr(g["Legs"])})
	if err != nil || e.Name != name || e.Load != load || e.Notes != nil || e.PrimaryGroupID != g["Legs"] {
		t.Fatalf("update = %+v, %v", e, err)
	}
	// Tracking can change until the exercise has variants.
	dur := TrackingDuration
	if e, err = UpdateExercise(ctx, h.db, u, e.ID, ExercisePatch{Tracking: &dur}); err != nil || e.Tracking != dur {
		t.Fatalf("tracking = %+v, %v", e, err)
	}
	mustExec(t, h.db, `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, scheme_key, target_seconds) VALUES (?, ?, ?, 'straight', 3, '3', 60)`,
		u, e.ID, e.Variations[0].ID)
	wr := TrackingWeightReps
	_, err = UpdateExercise(ctx, h.db, u, e.ID, ExercisePatch{Tracking: &wr})
	wantRule(t, err, "tracking_locked")
	mustExercise(t, h, u, NewExercise{Name: "Side Plank", PrimaryGroupID: g["Arms"]})
	taken := "side plank"
	_, err = UpdateExercise(ctx, h.db, u, e.ID, ExercisePatch{Name: &taken})
	wantRule(t, err, "exercise_exists")
}

func ptr[T any](v T) *T { return &v }

func TestDeleteExerciseRules(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	e := mustExercise(t, h, u, NewExercise{Name: "Curl", PrimaryGroupID: g["Arms"]})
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
	e := mustExercise(t, h, u, NewExercise{Name: "Curl", PrimaryGroupID: g["Arms"]})
	std := e.Variations[0]
	wantRule(t, DeleteVariation(ctx, h.db, u, std.ID), "last_variation")
	inc, err := CreateVariation(ctx, h.db, u, e.ID, "Incline bench")
	if err != nil || inc.SortOrder != 2 {
		t.Fatalf("create = %+v, %v", inc, err)
	}
	_, err = CreateVariation(ctx, h.db, u, e.ID, "INCLINE BENCH")
	wantRule(t, err, "variation_exists")
	_, err = RenameVariation(ctx, h.db, u, inc.ID, "standard")
	wantRule(t, err, "variation_exists")
	if v, err := RenameVariation(ctx, h.db, u, std.ID, "Standing"); err != nil || v.Name != "Standing" {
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
	theirs := mustExercise(t, h, other, NewExercise{Name: "Theirs", PrimaryGroupID: og["Arms"]})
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
	_, err = CreateVariation(ctx, h.db, u, theirs.ID, "X")
	nf("create variation", err)
	_, err = RenameVariation(ctx, h.db, u, theirs.Variations[0].ID, "X")
	nf("rename variation", err)
	_, err = SetVariationArchived(ctx, h.db, u, theirs.Variations[0].ID, true)
	nf("archive variation", err)
	nf("delete variation", DeleteVariation(ctx, h.db, u, theirs.Variations[0].ID))
	nf("reorder variations", ReorderVariations(ctx, h.db, u, theirs.ID, []int64{theirs.Variations[0].ID}))
	// Another user's muscle group can't be chosen.
	_, err = CreateExercise(ctx, h.db, u, NewExercise{Name: "X", PrimaryGroupID: og["Arms"]})
	wantInvalid(t, err)
	if es, _ := ListExercises(ctx, h.db, u, ExerciseFilter{IncludeArchived: true}); len(es) != 0 {
		t.Fatalf("list sees %d", len(es))
	}
}
