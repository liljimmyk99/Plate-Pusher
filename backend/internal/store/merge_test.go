package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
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

// newMergeFixture returns the fixture with a snapshot of its log, taken before
// any merge. A setup error fails t.
func newMergeFixture(t *testing.T) *mergeFixture {
	t.Helper()
	f := &mergeFixture{analyticsFixture: newAnalyticsFixture(t)}
	f.g = groupIDs(t, f.h, f.u)
	notes := "Thumbs up"
	f.hammer = mustExercise(t, f.h, f.u, NewExercise{Name: "Hammer Curl", GroupIDs: []int64{f.g["Back"], f.g["Arms"]}, Notes: &notes})
	f.hammerV = mustVariant(t, f.h, f.u, straight(f.hammer.Variations[0].ID, 3, 10, 3000))
	f.workoutWith(t, "2026-11-25",
		done{f.v1, []NewSet{segs(reps(9500, 10))}},
		done{f.hammerV, []NewSet{segs(reps(3000, 10))}},
	)
	f.logged = snapshotLog(t, f.h)
	return f
}

// input returns a merge of Curl and Hammer Curl into a new exercise called name,
// in Arms, keeping all three variations.
func (f *mergeFixture) input(name string) MergeInput {
	return MergeInput{
		Name: name, GroupIDs: []int64{f.g["Arms"]}, SourceIDs: []int64{f.curl.ID, f.hammer.ID},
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
	if e.Name != "Curl" || e.ID == f.curl.ID || !slices.Equal(e.GroupIDs, []int64{f.g["Arms"]}) || len(e.Variations) != 3 {
		t.Fatalf("merged = %+v", e)
	}
	want := []struct {
		id   int64
		name string
	}{{f.std, "Curl"}, {f.inc, "Curl · Incline"}, {f.hammer.Variations[0].ID, "Hammer Curl"}}
	for i, w := range want {
		if v := e.Variations[i]; v.ID != w.id || *v.Name != w.name || v.SortOrder != int64(i+1) {
			t.Fatalf("variation %d = %+v, want %+v", i, v, w)
		}
	}
	// Curl's groups match the new exercise's: no extras. Hammer Curl's Back
	// is missing from it, so its variation adds it, and keeps its notes.
	if len(e.Variations[0].ExtraGroupIDs) != 0 || e.Variations[0].Notes != nil {
		t.Fatalf("curl variation = %+v", e.Variations[0])
	}
	hv := e.Variations[2]
	if !slices.Equal(hv.ExtraGroupIDs, []int64{f.g["Back"]}) || len(hv.EffectiveGroupIDs) != 2 {
		t.Fatalf("hammer variation groups = %+v", hv)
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
	if err != nil || r.Items[0].Variant.ID != f.v1.ID || r.Items[0].Variant.ExerciseID != e.ID || r.Items[0].Variant.DisplayName != "Curl · Curl" {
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

// Sources may differ in load (and tracking): those live on the variations.
// An unnamed source variation and a named one merge; each keeps its load, and
// the groups the new exercise lacks stay as extras.
func TestMergeUnnamedAndNamedWithDifferentLoads(t *testing.T) {
	f := newMergeFixture(t)
	dips, err := GetExercise(f.ctx, f.h.db, f.u, f.dips.ExerciseID)
	if err != nil {
		t.Fatal(err)
	}
	if dips.Variations[0].Name != nil || f.hammer.Variations[0].Name != nil {
		t.Fatal("fixture variations should be unnamed")
	}
	// Name Hammer Curl's only variation so one source is named.
	if _, err := CreateVariation(f.ctx, f.h.db, f.u, f.hammer.ID, NewVariation{Name: "Rope", ExistingName: "Dumbbell", Load: LoadWeighted}); err != nil {
		t.Fatal(err)
	}
	f.hammer, _ = GetExercise(f.ctx, f.h.db, f.u, f.hammer.ID)
	e, err := MergeExercises(f.ctx, f.h.db, f.u, MergeInput{
		Name: "Push or pull", GroupIDs: []int64{f.g["Arms"]}, SourceIDs: []int64{f.dips.ExerciseID, f.hammer.ID},
		Variations: []MergeVariation{
			{VariationID: dips.Variations[0].ID, Name: "Dips"},
			{VariationID: f.hammer.Variations[0].ID, Name: "Hammer Curl · Dumbbell"},
			{VariationID: f.hammer.Variations[1].ID, Name: "Hammer Curl · Rope"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	dv := e.Variations[0]
	if *dv.Name != "Dips" || dv.Load != LoadBodyweight || !slices.Equal(dv.ExtraGroupIDs, []int64{f.g["Chest"]}) {
		t.Fatalf("dips variation = %+v", dv)
	}
	for _, hv := range e.Variations[1:] {
		if hv.Load != LoadWeighted || !slices.Equal(hv.ExtraGroupIDs, []int64{f.g["Back"]}) {
			t.Fatalf("hammer variation = %+v", hv)
		}
	}
	if got := snapshotLog(t, f.h); got != f.logged {
		t.Fatal("logged sets changed")
	}
}

// mergeErr runs the merge in as the user of f and returns only its error.
func mergeErr(f *mergeFixture, in MergeInput) error {
	_, err := MergeExercises(f.ctx, f.h.db, f.u, in)
	return err
}

func TestVariationNotesAndGroups(t *testing.T) {
	f := newAnalyticsFixture(t)
	g := groupIDs(t, f.h, f.u)
	notes := "  Lean back  "
	v, err := UpdateVariation(f.ctx, f.h.db, f.u, f.inc, VariationPatch{
		NotesSet: true, Notes: &notes, ExtrasSet: true, Extras: []int64{g["Shoulders"], g["Chest"]},
	})
	if err != nil {
		t.Fatal(err)
	}
	if *v.Notes != "Lean back" || len(v.ExtraGroupIDs) != 2 || *v.Name != "Incline" {
		t.Fatalf("variation = %+v", v)
	}

	// Its sets count in full for the exercise's group and both extras, in
	// volume and streaks; the other variation's sets count for Arms only.
	f.workoutWith(t, "2026-11-25", done{f.v2, []NewSet{segs(reps(2000, 12))}}, done{f.v1, []NewSet{segs(reps(5000, 10))}})
	wk, err := Weekly(f.ctx, f.h.db, f.u, "2026-11-23", "2026-11-29")
	if err != nil {
		t.Fatal(err)
	}
	got := ""
	for _, m := range wk.Weeks[0].MuscleGroups {
		got += fmt.Sprintf("%s %d %d; ", m.Name, m.Sets, m.Volume)
	}
	if want := "Chest 1 24000; Shoulders 1 24000; Arms 2 74000; "; got != want {
		t.Fatalf("muscle groups\n got %s\nwant %s", got, want)
	}
	fr, err := GetFrequency(f.ctx, f.h.db, f.u, "2026-11-26", 1)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range fr.MuscleGroupStreaks {
		if (s.ID == g["Shoulders"] || s.ID == g["Chest"] || s.ID == g["Arms"]) != s.TrainedThisWeek {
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
			if own != (len(bv.ExtraGroupIDs) > 0) || (own && (!slices.Contains(bv.ExtraGroupIDs, g["Shoulders"]) || *bv.Notes != "Lean back" || len(bv.ExtraGroupIDs) != 2)) {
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

	// Empty extras and null notes clear them; bad groups are refused.
	v, err = UpdateVariation(f.ctx, f.h.db, f.u, f.inc, VariationPatch{NotesSet: true, ExtrasSet: true})
	if err != nil || v.Notes != nil || len(v.ExtraGroupIDs) != 0 {
		t.Fatalf("cleared = %+v err=%v", v, err)
	}
	_, err = UpdateVariation(f.ctx, f.h.db, f.u, f.inc, VariationPatch{ExtrasSet: true, Extras: []int64{g["Chest"], g["Chest"]}})
	wantInvalid(t, err)
	if _, err := UpdateVariation(f.ctx, f.h.db, f.other, f.inc, VariationPatch{NotesSet: true}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user = %v", err)
	}
}
