package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"testing"
)

// mergeFixture: the analytics fixture's Curl (Standard, Incline; in a routine
// and a superset) plus a Hammer Curl on another muscle group, with how-to
// notes, both with finished workouts.
type mergeFixture struct {
	*analyticsFixture
	hammer  Exercise
	hammerV Variant
	g       map[string]int64
	logged  string
}

func newMergeFixture(t *testing.T) *mergeFixture {
	t.Helper()
	f := &mergeFixture{analyticsFixture: newAnalyticsFixture(t)}
	f.g = groupIDs(t, f.h, f.u)
	notes := "Thumbs up"
	f.hammer = mustExercise(t, f.h, f.u, NewExercise{Name: "Hammer Curl", PrimaryGroupID: f.g["Back"],
		SecondaryGroupIDs: []int64{f.g["Arms"]}, Notes: &notes})
	f.hammerV = mustVariant(t, f.h, f.u, straight(f.hammer.Variations[0].ID, 3, 10, 3000))
	f.workoutWith(t, "2026-11-25",
		done{f.v1, []NewSet{segs(reps(9500, 10))}},
		done{f.hammerV, []NewSet{segs(reps(3000, 10))}},
	)
	f.logged = snapshotLog(t, f.h)
	return f
}

func (f *mergeFixture) input(name string) MergeInput {
	return MergeInput{
		Name: name, PrimaryGroupID: f.g["Arms"], SourceIDs: []int64{f.curl.ID, f.hammer.ID},
		Variations: []MergeVariation{
			{VariationID: f.std, Name: "Curl"},
			{VariationID: f.inc, Name: "Curl · Incline"},
			{VariationID: f.hammer.Variations[0].ID, Name: "Hammer Curl"},
		},
	}
}

func TestMergeMovesVariationsAndKeepsEverythingLinked(t *testing.T) {
	f := newMergeFixture(t)
	weekBefore, err := Weekly(f.ctx, f.h.db, f.u, "2026-11-23", "2026-11-29")
	if err != nil {
		t.Fatal(err)
	}

	// The new name may be one of the sources' names.
	e, err := MergeExercises(f.ctx, f.h.db, f.u, f.input("Curl"))
	if err != nil {
		t.Fatal(err)
	}
	if e.Name != "Curl" || e.ID == f.curl.ID || e.PrimaryGroupID != f.g["Arms"] || len(e.Variations) != 3 {
		t.Fatalf("merged = %+v", e)
	}
	want := []struct {
		id   int64
		name string
	}{{f.std, "Curl"}, {f.inc, "Curl · Incline"}, {f.hammer.Variations[0].ID, "Hammer Curl"}}
	for i, w := range want {
		if v := e.Variations[i]; v.ID != w.id || v.Name != w.name || v.SortOrder != int64(i+1) {
			t.Fatalf("variation %d = %+v, want %+v", i, v, w)
		}
	}
	// Curl's groups match the new exercise's: they inherit. Hammer Curl's
	// differ, so its variation keeps them, with its notes.
	if e.Variations[0].Groups != nil || e.Variations[0].Notes != nil {
		t.Fatalf("curl variation = %+v", e.Variations[0])
	}
	hv := e.Variations[2]
	if hv.Groups == nil || hv.Groups.Primary != f.g["Back"] || len(hv.Groups.Secondary) != 1 || hv.Groups.Secondary[0] != f.g["Arms"] {
		t.Fatalf("hammer variation groups = %+v", hv.Groups)
	}
	if hv.Notes == nil || *hv.Notes != "Thumbs up" {
		t.Fatalf("hammer variation notes = %v", hv.Notes)
	}

	// Sources are gone; variants, routines, supersets and logged sets follow.
	for _, id := range []int64{f.curl.ID, f.hammer.ID} {
		if _, err := GetExercise(f.ctx, f.h.db, f.u, id); !errors.Is(err, ErrNotFound) {
			t.Fatalf("source %d still there: %v", id, err)
		}
	}
	if e.VariantCount != 5 || e.LastDone == nil || *e.LastDone != "2026-11-25" {
		t.Fatalf("variant count %d, last done %v", e.VariantCount, e.LastDone)
	}
	r, err := GetRoutine(f.ctx, f.h.db, f.u, f.routine.ID)
	if err != nil || r.Items[0].Variant.ID != f.v1.ID || r.Items[0].Variant.ExerciseID != e.ID || r.Items[0].Variant.VariationName != "Curl" {
		t.Fatalf("routine = %+v err=%v", r.Items, err)
	}
	if got := snapshotLog(t, f.h); got != f.logged {
		t.Fatalf("logged sets changed:\n%s\nwant\n%s", got, f.logged)
	}

	// Source names become aliases.
	ms, err := MatchNames(f.ctx, f.h.db, f.u, []string{"Hammer Curl", "curl"})
	if err != nil {
		t.Fatal(err)
	}
	if ms[0].Kind != MatchAlias || ms[0].Exercise.ID != e.ID || ms[1].Kind != MatchExact || ms[1].Exercise.ID != e.ID {
		t.Fatalf("matches = %+v %+v", ms[0], ms[1])
	}

	// Analytics don't shift: Hammer Curl's sets still count for Back.
	weekAfter, err := Weekly(f.ctx, f.h.db, f.u, "2026-11-23", "2026-11-29")
	if err != nil {
		t.Fatal(err)
	}
	if a, b := weekBefore.Weeks[0].MuscleGroups, weekAfter.Weeks[0].MuscleGroups; len(a) != len(b) || a[0] != b[0] || a[1] != b[1] {
		t.Fatalf("muscle groups changed: %+v -> %+v", a, b)
	}
}

func TestMergeRefusals(t *testing.T) {
	f := newMergeFixture(t)
	in := f.input("Curls")

	one := in
	one.SourceIDs = in.SourceIDs[:1]
	wantRule(t, mergeErr(f, one), "merge_sources")

	dup := in
	dup.SourceIDs = []int64{f.curl.ID, f.curl.ID}
	wantRule(t, mergeErr(f, dup), "merge_sources")

	missing := in
	missing.Variations = in.Variations[:2]
	wantRule(t, mergeErr(f, missing), "merge_sources")

	twice := in
	twice.Variations = []MergeVariation{in.Variations[0], in.Variations[0], in.Variations[2]}
	wantRule(t, mergeErr(f, twice), "merge_sources")

	sameName := in
	sameName.Variations = []MergeVariation{in.Variations[0], in.Variations[1], {VariationID: in.Variations[2].VariationID, Name: "curl"}}
	wantRule(t, mergeErr(f, sameName), "variation_exists")

	taken := in
	taken.Name = "Bench"
	wantRule(t, mergeErr(f, taken), "exercise_exists")

	tracking := in
	tracking.SourceIDs = []int64{f.curl.ID, f.plank.ExerciseID}
	wantRule(t, mergeErr(f, tracking), "merge_tracking_mismatch")

	load := in
	load.SourceIDs = []int64{f.curl.ID, f.dips.ExerciseID}
	wantRule(t, mergeErr(f, load), "merge_load_mismatch")

	// Another user's exercises are not found.
	if _, err := MergeExercises(f.ctx, f.h.db, f.other, in); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user = %v", err)
	}
	// Nothing changed.
	if _, err := GetExercise(f.ctx, f.h.db, f.u, f.hammer.ID); err != nil {
		t.Fatal(err)
	}
	if got := snapshotLog(t, f.h); got != f.logged {
		t.Fatal("logged sets changed")
	}
}

func mergeErr(f *mergeFixture, in MergeInput) error {
	_, err := MergeExercises(f.ctx, f.h.db, f.u, in)
	return err
}

func TestVariationNotesAndGroups(t *testing.T) {
	f := newAnalyticsFixture(t)
	g := groupIDs(t, f.h, f.u)
	notes := "  Lean back  "
	v, err := UpdateVariation(f.ctx, f.h.db, f.u, f.inc, VariationPatch{
		NotesSet: true, Notes: &notes, GroupsSet: true, Groups: &GroupChoice{Primary: g["Shoulders"], Secondary: []int64{g["Chest"]}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if *v.Notes != "Lean back" || v.Groups.Primary != g["Shoulders"] || v.Groups.Secondary[0] != g["Chest"] || v.Name != "Incline" {
		t.Fatalf("variation = %+v", v)
	}

	// Its sets count for its own primary group, in volume and streaks.
	f.workoutWith(t, "2026-11-25", done{f.v2, []NewSet{segs(reps(2000, 12))}})
	wk, err := Weekly(f.ctx, f.h.db, f.u, "2026-11-23", "2026-11-29")
	if err != nil {
		t.Fatal(err)
	}
	if mg := wk.Weeks[0].MuscleGroups; len(mg) != 1 || mg[0].ID != g["Shoulders"] || mg[0].Volume != 24000 {
		t.Fatalf("muscle groups = %+v", mg)
	}
	fr, err := GetFrequency(f.ctx, f.h.db, f.u, "2026-11-26", 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range fr.MuscleGroupStreaks {
		if (s.ID == g["Shoulders"]) != s.TrainedThisWeek {
			t.Fatalf("streak %+v", s)
		}
	}

	// The backup holds the variation's notes and groups.
	var buf bytes.Buffer
	if err := WriteBackup(f.ctx, f.h.db, f.u, &buf); err != nil {
		t.Fatal(err)
	}
	var doc backupDoc
	if err := json.Unmarshal(buf.Bytes(), &doc); err != nil {
		t.Fatal(err)
	}
	for _, e := range doc.Exercises {
		for _, bv := range e.Variations {
			own := bv.ID == f.inc
			if own != (bv.PrimaryGroupID != nil) || (own && (*bv.PrimaryGroupID != g["Shoulders"] || *bv.Notes != "Lean back" || len(bv.SecondaryGroupIDs) != 1)) {
				t.Fatalf("backup variation = %+v", bv)
			}
		}
	}

	// A group used only by a variation is in use; filters find the exercise.
	wantRule(t, DeleteMuscleGroup(f.ctx, f.h.db, f.u, g["Shoulders"]), "muscle_group_in_use")
	es, err := ListExercises(f.ctx, f.h.db, f.u, ExerciseFilter{GroupID: ptr(g["Shoulders"])})
	if err != nil || len(es) != 1 || es[0].ID != f.curl.ID {
		t.Fatalf("filter = %+v err=%v", es, err)
	}

	// Null inherits again and clears notes; bad groups are refused.
	v, err = UpdateVariation(f.ctx, f.h.db, f.u, f.inc, VariationPatch{NotesSet: true, GroupsSet: true})
	if err != nil || v.Notes != nil || v.Groups != nil {
		t.Fatalf("cleared = %+v err=%v", v, err)
	}
	_, err = UpdateVariation(f.ctx, f.h.db, f.u, f.inc, VariationPatch{GroupsSet: true, Groups: &GroupChoice{Primary: g["Arms"], Secondary: []int64{g["Arms"]}}})
	wantInvalid(t, err)
	if _, err := UpdateVariation(f.ctx, f.h.db, f.other, f.inc, VariationPatch{NotesSet: true}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user = %v", err)
	}
}
