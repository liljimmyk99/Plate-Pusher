package store

import (
	"errors"
	"testing"
)

func TestDeviationsNeverChangeTheRoutine(t *testing.T) {
	f := newWorkoutFixture(t)
	before, _ := GetRoutine(f.ctx, f.h.db, f.u, f.routine.ID)
	w := f.start(t, true, "2026-11-28")
	other := mustVariant(t, f.h, f.u, straight(f.std, 5, 5, 12000))

	// Skip, and undo it.
	e, err := SkipEntry(f.ctx, f.h.db, f.u, w.ID, w.Entries[2].ID)
	if err != nil || e.Status != EntrySkipped {
		t.Fatalf("skip = %v %v", e.Status, err)
	}
	_, _, err = LogSet(f.ctx, f.h.db, f.u, w.ID, e.ID, segs(reps(1, 1)))
	wantRule(t, err, "entry_skipped")
	if e, err = UnskipEntry(f.ctx, f.h.db, f.u, w.ID, e.ID); err != nil || e.Status != EntryPending {
		t.Fatalf("unskip = %v %v", e.Status, err)
	}

	// Swap: logged against the substitute, planned variant kept.
	e, err = SwapEntry(f.ctx, f.h.db, f.u, w.ID, w.Entries[0].ID, EntryTarget{VariantID: &other.ID})
	if err != nil || e.Variant.ID != other.ID || e.SwappedFrom == nil || e.SwappedFrom.ID != f.v1.ID {
		t.Fatalf("swap = %+v %v", e, err)
	}
	// Swap again via a new scheme: swapped_from stays the planned variant.
	sp := straight(f.inc, 4, 6, 1500)
	e, err = SwapEntry(f.ctx, f.h.db, f.u, w.ID, e.ID, EntryTarget{Spec: &sp})
	if err != nil || e.SwappedFrom.ID != f.v1.ID || e.Variant.SchemeKey != "4x6" {
		t.Fatalf("swap again = %+v %v", e, err)
	}
	e = f.log(t, w, 0, segs(reps(1500, 6)))
	if e.Sets[0].VariantID != e.Variant.ID {
		t.Fatal("set not logged against the substitute")
	}
	_, err = SwapEntry(f.ctx, f.h.db, f.u, w.ID, e.ID, EntryTarget{VariantID: &f.v1.ID})
	wantRule(t, err, "entry_has_sets")
	_, err = SkipEntry(f.ctx, f.h.db, f.u, w.ID, e.ID)
	wantRule(t, err, "entry_has_sets")
	_, err = SwapEntry(f.ctx, f.h.db, f.u, w.ID, w.Entries[1].ID, EntryTarget{VariantID: &other.ID})
	wantInvalid(t, err) // supersets aren't swapped
	ssv := f.ss.Members[0].Variant.ID
	_, err = SwapEntry(f.ctx, f.h.db, f.u, w.ID, w.Entries[2].ID, EntryTarget{VariantID: &ssv})
	wantInvalid(t, err) // a superset variant isn't isolated

	// Add ad-hoc entries, reorder, remove one.
	got, err := AddEntry(f.ctx, f.h.db, f.u, w.ID, EntryTarget{SupersetID: &f.ss.ID})
	if err != nil || len(got.Entries) != 4 || !got.Entries[3].AdHoc || got.Entries[3].Superset == nil {
		t.Fatalf("add superset = %v", err)
	}
	got, err = AddEntry(f.ctx, f.h.db, f.u, w.ID, EntryTarget{VariantID: &other.ID})
	if err != nil || len(got.Entries) != 5 {
		t.Fatalf("add variant = %v", err)
	}
	_, err = AddEntry(f.ctx, f.h.db, f.u, w.ID, EntryTarget{})
	wantInvalid(t, err)
	ids := []int64{got.Entries[4].ID, got.Entries[0].ID, got.Entries[1].ID, got.Entries[2].ID, got.Entries[3].ID}
	got, err = ReorderEntries(f.ctx, f.h.db, f.u, w.ID, ids)
	if err != nil || got.Entries[0].ID != ids[0] || got.Entries[4].Position != 5 {
		t.Fatalf("reorder = %v", err)
	}
	_, err = ReorderEntries(f.ctx, f.h.db, f.u, w.ID, ids[:4])
	wantInvalid(t, err)
	_, err = DeleteEntry(f.ctx, f.h.db, f.u, w.ID, got.Entries[2].ID)
	wantRule(t, err, "entry_planned")
	got, err = DeleteEntry(f.ctx, f.h.db, f.u, w.ID, ids[0])
	if err != nil || len(got.Entries) != 4 || got.Entries[0].Position != 1 || got.Entries[3].Position != 4 {
		t.Fatalf("delete = %v %+v", err, got.Entries)
	}
	if e, err = UpdateEntryNotes(f.ctx, f.h.db, f.u, w.ID, got.Entries[0].ID, str(" go slow ")); err != nil || *e.Notes != "go slow" {
		t.Fatalf("notes = %v", err)
	}

	// Tenancy.
	if _, err := SkipEntry(f.ctx, f.h.db, f.other, w.ID, w.Entries[2].ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user skip = %v", err)
	}
	if _, err := AddEntry(f.ctx, f.h.db, f.other, w.ID, EntryTarget{VariantID: &other.ID}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user add = %v", err)
	}

	// Finish: structure is frozen, sets and notes stay editable.
	done, _, err := FinishWorkout(f.ctx, f.h.db, f.u, w.ID)
	if err != nil {
		t.Fatal(err)
	}
	_, err = AddEntry(f.ctx, f.h.db, f.u, w.ID, EntryTarget{VariantID: &other.ID})
	wantRule(t, err, "workout_finished")
	var skipped Entry
	for _, e := range done.Entries {
		if e.Status == EntrySkipped && e.Variant != nil {
			skipped = e
		}
	}
	e, _, err = LogSet(f.ctx, f.h.db, f.u, w.ID, skipped.ID, segs(reps(2000, 12)))
	if err != nil || e.Status != EntryDone {
		t.Fatalf("history edit log = %v %v", e.Status, err)
	}
	e, err = DeleteSet(f.ctx, f.h.db, f.u, w.ID, e.ID, e.Sets[0].ID)
	if err != nil || e.Status != EntrySkipped {
		t.Fatalf("history edit delete = %v %v", e.Status, err)
	}

	after, _ := GetRoutine(f.ctx, f.h.db, f.u, f.routine.ID)
	if after.UpdatedAt != before.UpdatedAt || len(after.Items) != 3 || after.Items[0].Variant.ID != f.v1.ID {
		t.Fatalf("routine changed: %+v", after)
	}
}
