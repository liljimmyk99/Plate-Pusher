package store

import (
	"errors"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// logWithout returns the log snapshot with each set's variant id replaced
// through repl (old id to new id), so a merge can be checked to change nothing
// else.
func logWithout(snapshot string, repl map[int64]int64) string {
	lines := strings.Split(snapshot, "\n")
	for i, l := range lines {
		f := strings.Fields(l)
		if len(f) < 3 {
			continue
		}
		for from, to := range repl {
			if f[2] == strconv.FormatInt(from, 10) {
				f[2] = strconv.FormatInt(to, 10)
				break
			}
		}
		lines[i] = strings.Join(f, " ")
	}
	return strings.Join(lines, "\n")
}

// move moves or merges the variation id as in asks and returns the exercise it
// ends up on. An error fails t.
func (f *mergeFixture) move(t *testing.T, id int64, in MoveInput) Exercise {
	t.Helper()
	e, err := MoveVariation(f.ctx, f.h.db, f.u, id, in)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

// match returns how the import matching reads name against the fixture user's
// library. An error fails t.
func (f *mergeFixture) match(t *testing.T, name string) NameMatch {
	t.Helper()
	ms, err := MatchNames(f.ctx, f.h.db, f.u, []string{name})
	if err != nil {
		t.Fatal(err)
	}
	return ms[0]
}

// findVariation returns the variation id of the exercise e. It fails t when e
// doesn't have it.
func findVariation(t *testing.T, e Exercise, id int64) Variation {
	t.Helper()
	for _, v := range e.Variations {
		if v.ID == id {
			return v
		}
	}
	t.Fatalf("variation %d is not on %+v", id, e)
	return Variation{}
}

// Hammer Curl's only variation (3 × 10 like Standard, and 5 × 5) merges into
// Curl · Standard: the exercise goes, and the 3 × 10s become one.
func TestMergeVariationAcrossExercises(t *testing.T) {
	f := newMergeFixture(t)
	hid := f.hammer.Variations[0].ID
	other := mustVariant(t, f.h, f.u, straight(hid, 5, 5, 4000))
	if _, err := UpdateVariantTarget(f.ctx, f.h.db, f.u, f.hammerV.ID, TargetPatch{Weight: ptr64(3500)}); err != nil {
		t.Fatal(err)
	}
	mustNotes(t, f, f.std, "Elbows in")
	r := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Mix", Items: []ItemInput{item(f.hammerV), item(other)}})
	if _, err := SetVariantArchived(f.ctx, f.h.db, f.u, f.v1.ID, true); err != nil {
		t.Fatal(err)
	}

	e := f.move(t, hid, MoveInput{IntoID: &f.std})
	if e.ID != f.curl.ID || len(e.Variations) != 2 {
		t.Fatalf("exercise = %+v", e)
	}
	v := findVariation(t, e, f.std)
	if *v.Name != "Standard" || *v.Notes != "Elbows in\n\nThumbs up" || len(v.ExtraGroupIDs) != 0 {
		t.Fatalf("variation = %+v", v)
	}
	if _, err := GetExercise(f.ctx, f.h.db, f.u, f.hammer.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("emptied exercise: %v", err)
	}
	if got, want := snapshotLog(t, f.h), logWithout(f.logged, map[int64]int64{f.hammerV.ID: f.v1.ID}); strings.TrimSpace(got) != strings.TrimSpace(want) {
		t.Fatalf("log\n%s\nwant\n%s", got, want)
	}
	kept, err := GetVariant(f.ctx, f.h.db, f.u, f.v1.ID)
	if err != nil || *kept.TargetWeight != 9500 || kept.Archived {
		t.Fatalf("kept = %+v err=%v", kept, err)
	}
	r, err = GetRoutine(f.ctx, f.h.db, f.u, r.ID)
	if err != nil || r.Items[0].Variant.ID != f.v1.ID || r.Items[1].Variant.ID != other.ID || r.Items[1].Variant.VariationID != f.std {
		t.Fatalf("routine = %+v err=%v", r.Items, err)
	}
	h, err := GetVariantHistory(f.ctx, f.h.db, f.u, f.v1.ID, nil, 0)
	if err != nil || len(h.Items) != 1 || len(h.Items[0].Sets) != 2 {
		t.Fatalf("history = %+v err=%v", h, err)
	}
	if m := f.match(t, "hammer curl"); m.Kind != MatchAlias || m.Exercise.ID != e.ID || m.Exercise.VariationID == nil || *m.Exercise.VariationID != f.std {
		t.Fatalf("match = %+v", m)
	}
	assertForeignKeys(t, f)
}

func TestMergeVariationWithinExercise(t *testing.T) {
	f := newMergeFixture(t)
	// The fixture's superset holds both at 3 × 12: refused, naming it.
	_, err := MoveVariation(f.ctx, f.h.db, f.u, f.inc, MoveInput{IntoID: &f.std})
	wantRule(t, err, "variation_merge_superset")
	if re := new(RuleError); !errors.As(err, &re) || !strings.Contains(re.Message, "Curl · Standard + Curl · Incline") {
		t.Fatalf("message = %v", err)
	}

	seated, err := CreateVariation(f.ctx, f.h.db, f.u, f.curl.ID, NewVariation{Name: "Seated", ExtraGroupIDs: []int64{f.g["Back"]}})
	if err != nil {
		t.Fatal(err)
	}
	sv := mustVariant(t, f.h, f.u, straight(seated.ID, 3, 10, 5000))
	ss, err := CreateSuperset(f.ctx, f.h.db, f.u, nil, []MemberInput{spec(straight(seated.ID, 3, 8, 1000)), spec(straight(f.hammer.Variations[0].ID, 3, 8, 1000))})
	if err != nil {
		t.Fatal(err)
	}
	// An entry swapped between the two same-scheme variants stops being a swap.
	w := f.start(t, true, "2026-11-28")
	if _, err := SwapEntry(f.ctx, f.h.db, f.u, w.ID, w.Entries[0].ID, EntryTarget{VariantID: &sv.ID}); err != nil {
		t.Fatal(err)
	}
	if _, err := SetVariationArchived(f.ctx, f.h.db, f.u, f.std, true); err != nil {
		t.Fatal(err)
	}

	e := f.move(t, seated.ID, MoveInput{IntoID: &f.std})
	v := findVariation(t, e, f.std)
	if len(e.Variations) != 2 || v.Archived || !slices.Equal(v.ExtraGroupIDs, []int64{f.g["Back"]}) {
		t.Fatalf("merged = %+v", e)
	}
	w, err = GetWorkout(f.ctx, f.h.db, f.u, w.ID)
	if err != nil || w.Entries[0].Variant.ID != f.v1.ID || w.Entries[0].SwappedFrom != nil {
		t.Fatalf("entry = %+v err=%v", w.Entries[0], err)
	}
	ss, err = GetSuperset(f.ctx, f.h.db, f.u, ss.ID)
	if err != nil || ss.Members[0].Variant.VariationID != f.std {
		t.Fatalf("superset = %+v err=%v", ss, err)
	}
	if m := f.match(t, "Seated Curl"); m.Kind != MatchAlias || *m.Exercise.VariationID != f.std {
		t.Fatalf("match = %+v", m)
	}
	assertForeignKeys(t, f)
}

// A variation added to the wrong exercise moves with every id unchanged, and
// the other exercise's unnamed variation gets a name.
func TestMoveVariationToAnotherExercise(t *testing.T) {
	for _, keep := range []bool{false, true} {
		f := newMergeFixture(t)
		in := MoveInput{ExerciseID: &f.hammer.ID, Name: "Incline", KeepGroups: keep}
		_, err := MoveVariation(f.ctx, f.h.db, f.u, f.inc, in)
		wantRule(t, err, "variation_name_required")
		in.ExistingName = "incline"
		_, err = MoveVariation(f.ctx, f.h.db, f.u, f.inc, in)
		wantRule(t, err, "variation_exists")

		// Curl has Arms and so does Hammer Curl; give Curl one it lacks.
		if _, err := UpdateExercise(f.ctx, f.h.db, f.u, f.curl.ID, ExercisePatch{GroupIDs: &[]int64{f.g["Arms"], f.g["Legs"]}}); err != nil {
			t.Fatal(err)
		}
		in.ExistingName = "Standing"
		e := f.move(t, f.inc, in)
		if e.ID != f.hammer.ID || len(e.Variations) != 2 || *e.Variations[0].Name != "Standing" || e.Variations[1].ID != f.inc || *e.Variations[1].Name != "Incline" {
			t.Fatalf("exercise = %+v", e)
		}
		if got := slices.Contains(e.Variations[1].EffectiveGroupIDs, f.g["Legs"]); got != keep {
			t.Fatalf("keep=%v, groups %v", keep, e.Variations[1].EffectiveGroupIDs)
		}
		if got := snapshotLog(t, f.h); got != f.logged {
			t.Fatal("logged sets changed")
		}
		v2, err := GetVariant(f.ctx, f.h.db, f.u, f.v2.ID)
		if err != nil || v2.ExerciseID != f.hammer.ID || v2.DisplayName != "Hammer Curl · Incline" {
			t.Fatalf("variant = %+v err=%v", v2, err)
		}
		// Curl stays, with its other variation shown as just "Curl".
		c, err := GetExercise(f.ctx, f.h.db, f.u, f.curl.ID)
		if err != nil || len(c.Variations) != 1 || c.Variations[0].DisplayName != "Curl" {
			t.Fatalf("source = %+v err=%v", c, err)
		}
		if m := f.match(t, "Curl · Incline"); m.Kind != MatchAlias || *m.Exercise.VariationID != f.inc {
			t.Fatalf("match = %+v", m)
		}
		assertForeignKeys(t, f)
	}
}

// Undoing the import that created the destination leaves what moved there.
func TestMoveDetachesFromImports(t *testing.T) {
	f := newMergeFixture(t)
	dest := mustExercise(t, f.h, f.u, NewExercise{Name: "Imported", GroupIDs: []int64{f.g["Arms"]}})
	moved, err := CreateVariation(f.ctx, f.h.db, f.u, f.curl.ID, NewVariation{Name: "Planned"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.h.db.Exec(`INSERT INTO imports (id, user_id, file_name, format, status) VALUES (7, ?, 'x', 'csv', 'imported')`, f.u); err != nil {
		t.Fatal(err)
	}
	if _, err := f.h.db.Exec(`INSERT INTO import_created (import_id, user_id, kind, ref_id) VALUES (7, ?1, 'exercise', ?2), (7, ?1, 'variation', ?3)`, f.u, dest.ID, moved.ID); err != nil {
		t.Fatal(err)
	}
	f.move(t, moved.ID, MoveInput{ExerciseID: &dest.ID, Name: "Planned", ExistingName: "First"})
	if _, err := UndoImport(f.ctx, f.h.db, f.u, 7, false); err != nil {
		t.Fatal(err)
	}
	if e, err := GetExercise(f.ctx, f.h.db, f.u, dest.ID); err != nil || len(e.Variations) != 2 {
		t.Fatalf("after undo = %+v err=%v", e, err)
	}
}

func TestMoveVariationRefusals(t *testing.T) {
	f := newMergeFixture(t)
	hid, dips := f.hammer.Variations[0].ID, f.dips.VariationID
	// move moves or merges the variation id as in asks, on behalf of user, and
	// returns only the error.
	move := func(user, id int64, in MoveInput) error {
		_, err := MoveVariation(f.ctx, f.h.db, user, id, in)
		return err
	}
	wantInvalid(t, move(f.u, hid, MoveInput{}))
	wantInvalid(t, move(f.u, hid, MoveInput{IntoID: &f.std, ExerciseID: &f.curl.ID}))
	wantInvalid(t, move(f.u, hid, MoveInput{IntoID: &hid}))
	wantInvalid(t, move(f.u, hid, MoveInput{ExerciseID: &f.hammer.ID, Name: "X"}))
	wantInvalid(t, move(f.u, hid, MoveInput{ExerciseID: &f.curl.ID}))
	wantRule(t, move(f.u, hid, MoveInput{ExerciseID: &f.curl.ID, Name: "incline"}), "variation_exists")
	wantRule(t, move(f.u, hid, MoveInput{IntoID: &dips}), "variation_merge_mismatch")
	wantRule(t, move(f.u, hid, MoveInput{IntoID: &f.plank.VariationID}), "variation_merge_mismatch")
	// Another user's variation, on either side, isn't found.
	theirs := mustExercise(t, f.h, f.other, NewExercise{Name: "Theirs", GroupIDs: []int64{groupIDs(t, f.h, f.other)["Arms"]}})
	for _, err := range []error{
		move(f.other, hid, MoveInput{IntoID: &theirs.Variations[0].ID}),
		move(f.u, hid, MoveInput{IntoID: &theirs.Variations[0].ID}),
		move(f.u, hid, MoveInput{ExerciseID: &theirs.ID, Name: "X", ExistingName: "Y"}),
	} {
		if !errors.Is(err, ErrNotFound) {
			t.Fatalf("other user = %v", err)
		}
	}
	long := strings.Repeat("x", 3990)
	mustNotes(t, f, f.std, long)
	wantInvalid(t, move(f.u, hid, MoveInput{IntoID: &f.std}))

	if e, err := GetExercise(f.ctx, f.h.db, f.u, f.hammer.ID); err != nil || len(e.Variations) != 1 || e.Variations[0].Name != nil {
		t.Fatalf("hammer = %+v err=%v", e, err)
	}
	if got := snapshotLog(t, f.h); got != f.logged {
		t.Fatal("logged sets changed")
	}
}

// mustNotes sets the how-to notes of the variation id, owned by the user of f,
// to notes. An error fails t.
func mustNotes(t *testing.T, f *mergeFixture, id int64, notes string) {
	t.Helper()
	if _, err := UpdateVariation(f.ctx, f.h.db, f.u, id, VariationPatch{NotesSet: true, Notes: &notes}); err != nil {
		t.Fatal(err)
	}
}

// assertForeignKeys fails t if any row in the database of f breaks a foreign
// key.
func assertForeignKeys(t *testing.T, f *mergeFixture) {
	t.Helper()
	rows, err := f.h.db.Query(`PRAGMA foreign_key_check`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	if rows.Next() {
		t.Fatal("foreign key violation")
	}
}
