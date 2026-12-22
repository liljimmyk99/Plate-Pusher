package store

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// target returns the variant id as stored now, with its target load. An error
// fails t.
func (f *workoutFixture) target(t *testing.T, id int64) Variant {
	t.Helper()
	v, err := GetVariant(f.ctx, f.h.db, f.u, id)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestStraightPromptUpdateAndKeep(t *testing.T) {
	f := newWorkoutFixture(t)
	other := mustVariant(t, f.h, f.u, straight(f.std, 4, 10, 9500)) // same exercise, another scheme
	w := f.start(t, true, "2026-11-28")
	e := f.log(t, w, 0, segs(reps(9500, 10)))
	if len(e.Prompts) != 0 {
		t.Fatalf("as planned prompts = %+v", e.Prompts)
	}
	// An unplanned drop counts by its first segment.
	e = f.log(t, w, 0, segs(reps(10000, 8), reps(6000, 8)))
	if len(e.Prompts) != 1 || *e.Prompts[0].LoggedWeight != 10000 || *e.Prompts[0].CurrentWeight != 9500 || !e.Unanswered() {
		t.Fatalf("prompts = %+v", e.Prompts)
	}
	_, err := DecideTarget(f.ctx, f.h.db, f.u, w.ID, w.Entries[2].ID, "update")
	wantRule(t, err, "no_target_prompt")
	e, err = DecideTarget(f.ctx, f.h.db, f.u, w.ID, e.ID, "update")
	if err != nil || *e.TargetDecision != "update" || len(e.Prompts) != 0 {
		t.Fatalf("update = %+v %v", e, err)
	}
	if v := f.target(t, f.v1.ID); *v.TargetWeight != 10000 || v.SchemeKey != "3x10" {
		t.Fatalf("target = %d %s", *v.TargetWeight, v.SchemeKey)
	}
	if v := f.target(t, other.ID); *v.TargetWeight != 9500 {
		t.Fatal("another variant of the exercise changed")
	}
	// Logged weights are kept.
	if e.Sets[1].Segments[0].Weight != 10000 || e.Sets[1].Segments[1].Weight != 6000 {
		t.Fatalf("sets = %+v", e.Sets)
	}
	// Keep: nothing changes; logging again mid-workout asks again.
	e = f.log(t, w, 0, segs(reps(11000, 5)))
	e, err = DecideTarget(f.ctx, f.h.db, f.u, w.ID, e.ID, "keep")
	if err != nil || *e.TargetDecision != "keep" || len(e.Prompts) != 1 || e.Unanswered() {
		t.Fatalf("keep = %+v %v", e, err)
	}
	if v := f.target(t, f.v1.ID); *v.TargetWeight != 10000 {
		t.Fatalf("keep changed the target to %d", *v.TargetWeight)
	}
	e = f.log(t, w, 0, segs(reps(11000, 5)))
	if !e.Unanswered() {
		t.Fatal("a new set didn't reopen the prompt")
	}
	// Finish lists it; answering after finishing still works.
	done, _, err := FinishWorkout(f.ctx, f.h.db, f.u, w.ID)
	if err != nil {
		t.Fatal(err)
	}
	if un := Unanswered(done); len(un) != 1 || un[0].ID != e.ID {
		t.Fatalf("unanswered = %+v", un)
	}
	if _, err := DecideTarget(f.ctx, f.h.db, f.u, w.ID, e.ID, "update"); err != nil {
		t.Fatal(err)
	}
	if v := f.target(t, f.v1.ID); *v.TargetWeight != 11000 {
		t.Fatalf("target after summary = %d", *v.TargetWeight)
	}
	// Editing history keeps the answer and never changes the target.
	e, err = UpdateSet(f.ctx, f.h.db, f.u, w.ID, e.ID, e.Sets[0].ID, []Segment{reps(20000, 1)})
	if err != nil || e.TargetDecision == nil {
		t.Fatalf("history edit = %v %v", e.TargetDecision, err)
	}
	if v := f.target(t, f.v1.ID); *v.TargetWeight != 11000 {
		t.Fatal("a history edit changed the target")
	}
}

func TestDropAndSupersetPrompts(t *testing.T) {
	f := newWorkoutFixture(t)
	d := mustVariant(t, f.h, f.u, drop(f.std, domain.Step{Reps: 10, Weight: 13500}, domain.Step{Reps: 8, Weight: 11500}))
	ss, err := CreateSuperset(f.ctx, f.h.db, f.u, nil, []MemberInput{
		spec(straight(f.std, 3, 12, 2500)),
		spec(drop(f.inc, domain.Step{Reps: 10, Weight: 3000}, domain.Step{Reps: 8, Weight: 2000})),
	})
	if err != nil {
		t.Fatal(err)
	}
	r := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Mixed", Items: []ItemInput{item(d), ssItem(ss)}})
	w, err := StartWorkout(f.ctx, f.h.db, f.u, &r.ID, "2026-11-28")
	if err != nil {
		t.Fatal(err)
	}
	// Drop: the first set's steps (rising here) against the target steps.
	e := f.log(t, w, 0, segs(reps(12000, 10), reps(14000, 8)))
	f.log(t, w, 0, segs(reps(1, 1), reps(1, 1)))
	e = f.log(t, w, 0, segs(reps(1, 1), reps(1, 1)))
	if len(e.Prompts) != 1 || e.Prompts[0].Style != domain.StyleDrop || e.Prompts[0].LoggedSteps[1] != 14000 {
		t.Fatalf("drop prompts = %+v", e.Prompts)
	}
	if _, err := DecideTarget(f.ctx, f.h.db, f.u, w.ID, e.ID, "update"); err != nil {
		t.Fatal(err)
	}
	if v := f.target(t, d.ID); v.Steps[0].Weight != 12000 || v.Steps[1].Weight != 14000 || v.Steps[0].Reps != 10 || v.SchemeKey != "1x10>8" {
		t.Fatalf("drop target = %+v", v.Steps)
	}

	// Superset: each differing member gets a prompt; update changes only those members.
	a, b := ss.Members[0].Variant.ID, ss.Members[1].Variant.ID
	f.log(t, w, 1, NewSet{VariantID: &a, Segments: []Segment{reps(2500, 12)}})
	e = f.log(t, w, 1, NewSet{VariantID: &b, Segments: []Segment{reps(3500, 10), reps(2000, 8)}})
	if len(e.Prompts) != 1 || e.Prompts[0].VariantID != b {
		t.Fatalf("superset prompts = %+v", e.Prompts)
	}
	if _, err := DecideTarget(f.ctx, f.h.db, f.u, w.ID, e.ID, "update"); err != nil {
		t.Fatal(err)
	}
	if v := f.target(t, b); v.Steps[0].Weight != 3500 || v.Steps[1].Weight != 2000 {
		t.Fatalf("member target = %+v", v.Steps)
	}
	if v := f.target(t, a); *v.TargetWeight != 2500 {
		t.Fatal("the matching member changed")
	}
	// The isolated variants of the same exercise are untouched.
	if v := f.target(t, f.v1.ID); *v.TargetWeight != 9500 {
		t.Fatal("isolated variant changed")
	}
}

func TestSwappedEntryPromptUpdatesTheSubstitute(t *testing.T) {
	f := newWorkoutFixture(t)
	w := f.start(t, true, "2026-11-28")
	sub := mustVariant(t, f.h, f.u, straight(f.inc, 3, 8, 4000))
	if _, err := SwapEntry(f.ctx, f.h.db, f.u, w.ID, w.Entries[0].ID, EntryTarget{VariantID: &sub.ID}); err != nil {
		t.Fatal(err)
	}
	e := f.log(t, w, 0, segs(reps(4500, 8)))
	if _, err := DecideTarget(f.ctx, f.h.db, f.u, w.ID, e.ID, "update"); err != nil {
		t.Fatal(err)
	}
	if v := f.target(t, sub.ID); *v.TargetWeight != 4500 {
		t.Fatalf("substitute = %d", *v.TargetWeight)
	}
	if v := f.target(t, f.v1.ID); *v.TargetWeight != 9500 {
		t.Fatal("the planned variant changed")
	}
}
