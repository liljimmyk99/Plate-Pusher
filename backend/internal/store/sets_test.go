package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// reps returns a segment of r reps at weight w (hundredths of a pound).
func reps(w, r int64) Segment { return Segment{Weight: w, Reps: &r} }

// secs returns a timed segment of s seconds.
func secs(s int64) Segment { return Segment{Seconds: &s} }

// str returns a pointer to s.
func str(s string) *string { return &s }

// segs returns a new set made of the segments s.
func segs(s ...Segment) NewSet { return NewSet{Segments: s} }

// ptr64 returns a pointer to v.
func ptr64(v int64) *int64 { return &v }

// log logs the set n on the entry at index entry of w and returns that entry. An
// error fails t.
func (f *workoutFixture) log(t *testing.T, w Workout, entry int, n NewSet) Entry {
	t.Helper()
	e, _, err := LogSet(f.ctx, f.h.db, f.u, w.ID, w.Entries[entry].ID, n)
	if err != nil {
		t.Fatal(err)
	}
	return e
}

func TestLogStraightSetsAndIdempotency(t *testing.T) {
	f := newWorkoutFixture(t)
	w := f.start(t, true, "2026-11-28")
	n := NewSet{ClientID: str("c-1"), Segments: []Segment{reps(9500, 10)}}
	e := f.log(t, w, 0, n)
	// A retry with the same client_id saves nothing new.
	again, created, err := LogSet(f.ctx, f.h.db, f.u, w.ID, w.Entries[0].ID, n)
	if err != nil || created || len(again.Sets) != 1 {
		t.Fatalf("retry = %v %v %d", err, created, len(again.Sets))
	}
	e = f.log(t, w, 0, segs(reps(10000, 8)))
	e = f.log(t, w, 0, segs(reps(10000, 6)))
	// A different number of sets than the scheme is fine.
	e = f.log(t, w, 0, segs(reps(10000, 5)))
	if len(e.Sets) != 4 || e.Sets[0].SetNumber != 1 || e.Sets[3].SetNumber != 4 || *e.Sets[0].ClientID != "c-1" || e.Sets[0].VariantID != f.v1.ID {
		t.Fatalf("sets = %+v", e.Sets)
	}
	// Delete renumbers.
	e, err = DeleteSet(f.ctx, f.h.db, f.u, w.ID, e.ID, e.Sets[1].ID)
	if err != nil || len(e.Sets) != 3 || e.Sets[1].SetNumber != 2 || *e.Sets[1].Segments[0].Reps != 6 || e.Sets[2].SetNumber != 3 {
		t.Fatalf("after delete = %v %+v", err, e.Sets)
	}
	// Update replaces segments, adding an unplanned drop.
	e, err = UpdateSet(f.ctx, f.h.db, f.u, w.ID, e.ID, e.Sets[2].ID, []Segment{reps(10000, 5), reps(8000, 4)})
	if err != nil || len(e.Sets[2].Segments) != 2 || e.Sets[2].Segments[1].Weight != 8000 {
		t.Fatalf("after update = %v %+v", err, e.Sets[2])
	}
}

func TestLogDropSetsAnyDirection(t *testing.T) {
	f := newWorkoutFixture(t)
	d := mustVariant(t, f.h, f.u, drop(f.std, domain.Step{Reps: 10, Weight: 13500}, domain.Step{Reps: 8, Weight: 11500}))
	r := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Drops", Items: []ItemInput{item(d)}})
	w, err := StartWorkout(f.ctx, f.h.db, f.u, &r.ID, "2026-11-28")
	if err != nil {
		t.Fatal(err)
	}
	f.log(t, w, 0, segs(reps(13500, 10), reps(11500, 8), reps(9500, 6)))
	e := f.log(t, w, 0, segs(reps(9500, 6), reps(11500, 8), reps(13500, 10))) // rising
	if len(e.Sets) != 2 || len(e.Sets[0].Segments) != 3 || e.Sets[1].Segments[2].Weight != 13500 {
		t.Fatalf("drop sets = %+v", e.Sets)
	}
}

func TestLogSupersetRounds(t *testing.T) {
	f := newWorkoutFixture(t)
	w := f.start(t, true, "2026-11-28")
	a, b := f.ss.Members[0].Variant.ID, f.ss.Members[1].Variant.ID
	for round := int64(1); round <= 2; round++ {
		f.log(t, w, 1, NewSet{VariantID: &a, Segments: []Segment{reps(2500, 12)}})
		f.log(t, w, 1, NewSet{VariantID: &b, Segments: []Segment{reps(2000, 12)}})
	}
	e, _, err := LogSet(f.ctx, f.h.db, f.u, w.ID, w.Entries[1].ID, NewSet{VariantID: &a, RoundNumber: ptr64(2), Segments: []Segment{reps(1, 1)}})
	wantRule(t, err, "set_exists")
	e = f.log(t, w, 1, NewSet{VariantID: &a, RoundNumber: ptr64(3), Segments: []Segment{reps(2500, 10)}})
	var order []string
	for _, s := range e.Sets {
		m := "A"
		if s.VariantID == b {
			m = "B"
		}
		order = append(order, fmt.Sprintf("%d%s", *s.RoundNumber, m))
	}
	if strings.Join(order, " ") != "1A 1B 2A 2B 3A" {
		t.Fatalf("rounds = %v", order)
	}
	_, _, err = LogSet(f.ctx, f.h.db, f.u, w.ID, w.Entries[1].ID, segs(reps(1, 1)))
	wantInvalid(t, err) // a member is required
	_, _, err = LogSet(f.ctx, f.h.db, f.u, w.ID, w.Entries[1].ID, NewSet{VariantID: &f.v1.ID, Segments: []Segment{reps(1, 1)}})
	wantInvalid(t, err) // not a member
}

func TestLogSetValidation(t *testing.T) {
	f := newWorkoutFixture(t)
	g := groupIDs(t, f.h, f.u)
	plank := mustExercise(t, f.h, f.u, NewExercise{Name: "Plank", GroupIDs: []int64{g["Cardio"]}, Tracking: TrackingDuration})
	sixty := int64(60)
	pv := mustVariant(t, f.h, f.u, VariantSpec{VariationID: plank.Variations[0].ID, Scheme: domain.Scheme{Style: domain.StyleStraight, Sets: 3, TargetSeconds: &sixty}})
	r := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Mixed", Items: []ItemInput{item(f.v1), item(pv)}})
	w, err := StartWorkout(f.ctx, f.h.db, f.u, &r.ID, "2026-11-28")
	if err != nil {
		t.Fatal(err)
	}
	// try logs the set n on the entry at index entry of the workout and returns
	// only the error.
	try := func(entry int, n NewSet) error {
		_, _, err := LogSet(f.ctx, f.h.db, f.u, w.ID, w.Entries[entry].ID, n)
		return err
	}
	wantRule(t, try(0, segs(reps(-1, 10))), "negative_weight")
	wantInvalid(t, try(0, segs(secs(60))))
	wantInvalid(t, try(0, segs()))
	wantInvalid(t, try(1, segs(reps(0, 10))))
	wantInvalid(t, try(1, segs(secs(60), secs(30))))
	wantInvalid(t, try(0, NewSet{RoundNumber: ptr64(1), Segments: []Segment{reps(1, 1)}}))
	if err := try(1, segs(secs(60))); err != nil {
		t.Fatal(err)
	}
	if err := try(0, segs(reps(0, 10))); err != nil { // zero weight is fine
		t.Fatal(err)
	}
	// Another user's workout or entry is not found.
	if _, _, err := LogSet(f.ctx, f.h.db, f.other, w.ID, w.Entries[0].ID, segs(reps(1, 1))); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user = %v", err)
	}
	if _, err := UpdateSet(f.ctx, f.h.db, f.other, w.ID, w.Entries[0].ID, 1, []Segment{reps(1, 1)}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user update = %v", err)
	}
}

// snapshotLog returns every logged set and segment in h as text. An error fails
// t.
func snapshotLog(t *testing.T, h *testDBHandle) string {
	t.Helper()
	rows, err := h.db.Query(`SELECT s.id, s.entry_id, s.variant_id, s.set_number, coalesce(s.round_number, 0), s.updated_at,
		g.position, g.weight, coalesce(g.reps, -1), coalesce(g.seconds, -1)
		FROM logged_sets s JOIN set_segments g ON g.logged_set_id = s.id ORDER BY s.id, g.position`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var b strings.Builder
	for rows.Next() {
		var a, c, d, e, r, p, wt, rp, sc int64
		var u string
		if err := rows.Scan(&a, &c, &d, &e, &r, &u, &p, &wt, &rp, &sc); err != nil {
			t.Fatal(err)
		}
		fmt.Fprintln(&b, a, c, d, e, r, u, p, wt, rp, sc)
	}
	return b.String()
}

func TestPlanChangesNeverTouchLoggedSets(t *testing.T) {
	f := newWorkoutFixture(t)
	ctx := context.Background()
	w := f.start(t, true, "2026-11-28")
	f.log(t, w, 0, segs(reps(9500, 10), reps(8000, 8)))
	a := f.ss.Members[0].Variant.ID
	f.log(t, w, 1, NewSet{VariantID: &a, Segments: []Segment{reps(2500, 12)}})
	if _, _, err := FinishWorkout(ctx, f.h.db, f.u, w.ID); err != nil {
		t.Fatal(err)
	}
	before := snapshotLog(t, f.h)
	if before == "" {
		t.Fatal("nothing logged")
	}
	g := groupIDs(t, f.h, f.u)
	// steps fails the test if err, the result of one plan change, isn't nil.
	steps := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	_, err := UpdateVariantTarget(ctx, f.h.db, f.u, f.v1.ID, TargetPatch{Weight: ptr64(14000)})
	steps(err)
	_, err = UpdateExercise(ctx, f.h.db, f.u, f.curl.ID, ExercisePatch{Name: str("Renamed curl")})
	steps(err)
	_, err = RenameVariation(ctx, f.h.db, f.u, f.std, "Renamed")
	steps(err)
	_, err = SetVariantArchived(ctx, f.h.db, f.u, f.v1.ID, true)
	steps(err)
	_, err = SetExerciseArchived(ctx, f.h.db, f.u, f.curl.ID, true)
	steps(err)
	_, err = SetMuscleGroupDeprecated(ctx, f.h.db, f.u, g["Arms"], true)
	steps(err)
	_, err = ReplaceSupersetMembers(ctx, f.h.db, f.u, f.ss.ID, []MemberInput{spec(straight(f.std, 4, 8, 3000)), spec(straight(f.inc, 4, 8, 2000))})
	steps(err)
	_, err = UpdateRoutine(ctx, f.h.db, f.u, f.routine.ID, RoutinePatch{Name: str("Renamed routine")})
	steps(err)
	_, err = ReplaceRoutineItems(ctx, f.h.db, f.u, f.routine.ID, []ItemInput{item(f.v2)})
	steps(err)
	steps(DeleteRoutine(ctx, f.h.db, f.u, f.routine.ID))
	if after := snapshotLog(t, f.h); after != before {
		t.Fatalf("logged sets changed:\nbefore:\n%s\nafter:\n%s", before, after)
	}
	got, err := GetWorkout(ctx, f.h.db, f.u, w.ID)
	if err != nil || got.RoutineName == nil || *got.RoutineName != "Arms A" || got.RoutineID != nil {
		t.Fatalf("workout after routine delete = %+v, %v", got, err)
	}
}

func TestHistoryBlocksDeleteAndLoad(t *testing.T) {
	f := newWorkoutFixture(t)
	ctx := context.Background()
	w := f.start(t, true, "2026-11-28")
	f.log(t, w, 0, segs(reps(9500, 10)))
	wantRule(t, DeleteVariant(ctx, f.h.db, f.u, f.v1.ID), "variant_has_history")
	wantRule(t, DeleteExercise(ctx, f.h.db, f.u, f.curl.ID), "exercise_has_history")
	wantRule(t, DeleteVariation(ctx, f.h.db, f.u, f.std), "variation_has_history")
	// The superset was only planned (no sets) but its entry is history.
	wantRule(t, DeleteSuperset(ctx, f.h.db, f.u, f.ss.ID), "superset_has_history")
	_, err := UpdateVariation(ctx, f.h.db, f.u, f.std, VariationPatch{Load: str(LoadAssisted)})
	wantRule(t, err, "load_locked")
	if _, err := SetVariantArchived(ctx, f.h.db, f.u, f.v1.ID, true); err != nil {
		t.Fatal(err)
	}
}

func TestExpandShorthandOnEntries(t *testing.T) {
	f := newWorkoutFixture(t)
	g := groupIDs(t, f.h, f.u)
	dip := mustExercise(t, f.h, f.u, NewExercise{Name: "Dip", GroupIDs: []int64{g["Chest"]}, Load: LoadBodyweight})
	dv := mustVariant(t, f.h, f.u, straight(dip.Variations[0].ID, 3, 10, 0))
	r := mustRoutine(t, f.h, f.u, NewRoutine{Name: "BW", Items: []ItemInput{item(dv), ssItem(f.ss)}})
	w, err := StartWorkout(f.ctx, f.h.db, f.u, &r.ID, "2026-11-28")
	if err != nil {
		t.Fatal(err)
	}
	e, created, err := ExpandShorthand(f.ctx, f.h.db, f.u, w.ID, w.Entries[0].ID, "2x10 BW + 25", nil)
	if err != nil || !created || len(e.Sets) != 2 || e.Sets[1].Segments[0].Weight != 2500 {
		t.Fatalf("bw = %+v %v", e.Sets, err)
	}
	_, _, err = ExpandShorthand(f.ctx, f.h.db, f.u, w.ID, w.Entries[1].ID, "3x10 @10", nil)
	wantInvalid(t, err) // supersets go round by round
	_, _, err = ExpandShorthand(f.ctx, f.h.db, f.u, w.ID, w.Entries[0].ID, "3x10 @", nil)
	wantRule(t, err, "invalid_shorthand")
	// The routine is untouched and the target unchanged.
	if v := f.target(t, dv.ID); *v.TargetWeight != 0 {
		t.Fatal("target changed")
	}
}
