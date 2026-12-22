package store

import (
	"context"
	"fmt"
	"slices"
	"testing"
)

// search returns the results of searching for q as userID in h, from the first
// workout on. An error fails t.
func search(t *testing.T, h *testDBHandle, userID int64, q string) SearchResults {
	t.Helper()
	r, err := Search(context.Background(), h.db, userID, q, 0)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// exec runs query with args on h and returns the last inserted row's id. An
// error fails t.
func exec(t *testing.T, h *testDBHandle, query string, args ...any) int64 {
	t.Helper()
	res, err := h.db.Exec(query, args...)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	return id
}

// matchedIn returns the text p points to, or "-" for nil.
func matchedIn(p *string) string {
	if p == nil {
		return "-"
	}
	return *p
}

func TestSearchExercises(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	notes := "Keep elbows tucked"
	e := mustExercise(t, h, u, NewExercise{Name: "Übung Curl", GroupIDs: []int64{g["Arms"]}, Notes: &notes})
	inc, err := CreateVariation(ctx, h.db, u, e.ID, NewVariation{Name: "Incline bench", ExistingName: "Standard"})
	if err != nil {
		t.Fatal(err)
	}
	exec(t, h, `UPDATE variations SET notes = 'slow ΟΔΟΣ', archived = 1 WHERE id = ?`, inc.ID)
	exec(t, h, `INSERT INTO exercise_aliases (user_id, exercise_id, alias) VALUES (?, ?, 'Flexion')`, u, e.ID)
	exec(t, h, `UPDATE exercises SET archived = 1 WHERE id = ?`, e.ID)

	for q, variations := range map[string][]string{
		"ÜBUNG":          {},                // name
		"flexion":        {},                // alias
		"elbows curl":    {"Standard"},      // how-to notes, on the variation
		"incline":        {"Incline bench"}, // variation name
		"οδος":           {"Incline bench"}, // variation notes, either sigma
		" curl  INCLINE": {"Incline bench"},
		"flexion bench":  {"Incline bench"},
		"elbows incline": {}, // words split across two variations list neither
	} {
		r := search(t, h, u, q)
		if len(r.Exercises) != 1 || !r.Exercises[0].Archived {
			t.Fatalf("%q: %+v", q, r.Exercises)
		}
		got := []string{}
		for _, v := range r.Exercises[0].MatchedVariations {
			got = append(got, *v.Name)
		}
		if !slices.Equal(got, variations) {
			t.Errorf("%q: variations = %v, want %v", q, got, variations)
		}
	}
	// Every word must be found, and Arms (the muscle group) isn't searched.
	for _, q := range []string{"curl squat", "arms"} {
		if r := search(t, h, u, q); len(r.Exercises) != 0 {
			t.Errorf("%q: %+v", q, r.Exercises)
		}
	}
	mustExercise(t, h, u, NewExercise{Name: "ab curl", GroupIDs: []int64{g["Arms"]}})
	if r := search(t, h, u, "curl"); len(r.Exercises) != 2 || r.Exercises[0].Name != "ab curl" {
		t.Fatalf("order = %+v", r.Exercises)
	}
}

func TestSearchRoutines(t *testing.T) {
	ctx := context.Background()
	f := newWorkoutFixture(t)
	g, err := CreateRoutineGroup(ctx, f.h.db, f.u, "Pull days")
	if err != nil {
		t.Fatal(err)
	}
	exec(t, f.h, `UPDATE routines SET group_id = ?, notes = 'heavy' WHERE id = ?`, g.ID, f.routine.ID)
	exec(t, f.h, `UPDATE supersets SET name = 'Finisher' WHERE id = ?`, f.ss.ID)
	// A routine that reaches the exercise only through a superset.
	mustRoutine(t, f.h, f.u, NewRoutine{Name: "Zed", Items: []ItemInput{ssItem(f.ss)}})

	for q, want := range map[string]string{
		"arms heavy":    "-", // name and notes
		"pull arms":     "-", // group name; no exercise holds a word
		"pull curl":     "Curl · Standard",
		"finisher arms": "-",              // superset name
		"arms incline":  "Curl · Incline", // the word the name lacks
		"curl":          "Curl · Standard",
	} {
		r := search(t, f.h, f.u, q)
		var got []SearchRoutine
		for _, x := range r.Routines {
			if x.ID == f.routine.ID {
				got = append(got, x)
			}
		}
		if len(got) != 1 || matchedIn(got[0].MatchedIn) != want || matchedIn(got[0].GroupName) != "Pull days" {
			t.Errorf("%q: %+v, matched_in %q want %q", q, got, matchedIn(got[0].MatchedIn), want)
		}
	}
	r := search(t, f.h, f.u, "incline")
	if len(r.Routines) != 2 || r.Routines[0].Name != "Arms A" || r.Routines[1].Name != "Zed" || r.Routines[1].GroupName != nil {
		t.Fatalf("routines = %+v", r.Routines)
	}
	if r := search(t, f.h, f.u, "arms squat"); len(r.Routines) != 0 {
		t.Fatalf("routines = %+v", r.Routines)
	}
}

func TestSearchWorkouts(t *testing.T) {
	f := newWorkoutFixture(t)
	g := groupIDs(t, f.h, f.u)
	names := []string{"Skipped Press", "Planned Row", "Done Swap"}
	var variants []Variant
	for _, n := range names {
		e := mustExercise(t, f.h, f.u, NewExercise{Name: n, GroupIDs: []int64{g["Chest"]}})
		variants = append(variants, mustVariant(t, f.h, f.u, straight(e.Variations[0].ID, 3, 5, 100)))
	}
	w := f.start(t, false, "2026-03-02")
	// entry inserts an entry at position pos of the workout w with this variant,
	// swappedFrom (the planned variant, or nil), status and notes ("" stores
	// none), and returns its id.
	entry := func(pos int, variant, swappedFrom any, status, notes string) int64 {
		return exec(t, f.h, `INSERT INTO workout_entries (workout_id, user_id, position, variant_id, swapped_from_variant_id, status, notes)
			VALUES (?, ?, ?, ?, ?, ?, nullif(?, ''))`, w.ID, f.u, pos, variant, swappedFrom, status, notes)
	}
	skipped := entry(1, variants[0].ID, nil, EntrySkipped, "")
	swapped := entry(2, variants[2].ID, variants[1].ID, EntryDone, "tempo pause")
	f.rawSet(t, skipped, variants[0].ID, 1, 100, 5)
	f.rawSet(t, swapped, variants[2].ID, 1, 100, 5)
	exec(t, f.h, `UPDATE workouts SET notes = 'felt strong' WHERE id = ?`, w.ID)

	if r := search(t, f.h, f.u, "swap"); r.WorkoutTotal != 0 || len(r.Workouts) != 0 {
		t.Fatalf("in progress workout found: %+v", r.Workouts)
	}
	exec(t, f.h, `UPDATE workouts SET finished_at = '2026-03-02T10:00:00Z' WHERE id = ?`, w.ID)

	for q, want := range map[string]string{
		"empty strong":   "-",         // no routine, workout notes
		"tempo":          "-",         // entry note, held by no exercise
		"swap":           "Done Swap", // logged
		"strong swap":    "Done Swap",
		"skipped":        "none",
		"planned":        "none",
		"strong planned": "none",
	} {
		r := search(t, f.h, f.u, q)
		got := "none"
		if len(r.Workouts) == 1 {
			got = matchedIn(r.Workouts[0].MatchedIn)
		}
		if got != want || r.WorkoutTotal != len(r.Workouts) {
			t.Errorf("%q: %q, want %q (%+v)", q, got, want, r)
		}
	}
}

func TestSearchWorkoutOrderAndPaging(t *testing.T) {
	ctx := context.Background()
	f := newWorkoutFixture(t)
	for i := 1; i <= 23; i++ {
		exec(t, f.h, `INSERT INTO workouts (user_id, routine_name, date, finished_at) VALUES (?, 'Legs', ?, '2026-01-01T00:00:00Z')`,
			f.u, fmt.Sprintf("2026-01-%02d", i))
	}
	for offset, want := range map[int][]string{0: {"2026-01-23", "2026-01-04"}, 20: {"2026-01-03", "2026-01-01"}} {
		r, err := Search(ctx, f.h.db, f.u, "legs", offset)
		if err != nil {
			t.Fatal(err)
		}
		n := len(r.Workouts)
		if r.WorkoutTotal != 23 || n != min(20, 23-offset) || r.Workouts[0].Date != want[0] || r.Workouts[n-1].Date != want[1] {
			t.Errorf("offset %d: total %d, %+v", offset, r.WorkoutTotal, r.Workouts)
		}
	}
	r, err := Search(ctx, f.h.db, f.u, "legs", 100)
	if err != nil || len(r.Workouts) != 0 || r.WorkoutTotal != 23 {
		t.Fatalf("past the end = %+v, %v", r, err)
	}
}

func TestSearchIsolatesUsers(t *testing.T) {
	ctx := context.Background()
	f := newWorkoutFixture(t)
	w := f.start(t, true, "2026-03-02")
	exec(t, f.h, `UPDATE workouts SET finished_at = '2026-03-02T10:00:00Z' WHERE id = ?`, w.ID)
	if r := search(t, f.h, f.u, "arms"); len(r.Routines) != 1 || r.WorkoutTotal != 1 {
		t.Fatalf("owner = %+v", r)
	}
	for _, q := range []string{"arms", "curl"} {
		r, err := Search(ctx, f.h.db, f.other, q, 0)
		if err != nil || len(r.Exercises)+len(r.Routines)+r.WorkoutTotal != 0 {
			t.Fatalf("other user found %q: %+v, %v", q, r, err)
		}
	}
}
