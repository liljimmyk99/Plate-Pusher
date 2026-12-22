package store

import (
	"context"
	"errors"
	"testing"
)

type workoutFixture struct {
	*variantFixture
	v1, v2  Variant
	ss      Superset
	routine RoutineDetail
	ctx     context.Context
}

// newWorkoutFixture returns the variant fixture with two variants, a superset
// and a routine "Arms A" holding all three. A setup error fails t.
func newWorkoutFixture(t *testing.T) *workoutFixture {
	t.Helper()
	f := &workoutFixture{variantFixture: newVariantFixture(t), ctx: context.Background()}
	f.v1 = mustVariant(t, f.h, f.u, straight(f.std, 3, 10, 9500))
	f.v2 = mustVariant(t, f.h, f.u, straight(f.inc, 3, 12, 2000))
	ss, err := CreateSuperset(f.ctx, f.h.db, f.u, nil, []MemberInput{spec(straight(f.std, 3, 12, 2500)), spec(straight(f.inc, 3, 12, 2000))})
	if err != nil {
		t.Fatal(err)
	}
	f.ss = ss
	f.routine = mustRoutine(t, f.h, f.u, NewRoutine{Name: "Arms A", Items: []ItemInput{item(f.v1), ssItem(ss), item(f.v2)}})
	return f
}

// start starts a workout on date, from the fixture's routine or empty when
// routine is false, and returns it. An error fails t.
func (f *workoutFixture) start(t *testing.T, routine bool, date string) Workout {
	t.Helper()
	var rid *int64
	if routine {
		rid = &f.routine.ID
	}
	w, err := StartWorkout(f.ctx, f.h.db, f.u, rid, date)
	if err != nil {
		t.Fatal(err)
	}
	return w
}

// rawSet logs set number n of variantID on entryID with SQL, as one segment of
// reps at weight (the set API arrives in #29). An error fails t.
func (f *workoutFixture) rawSet(t *testing.T, entryID, variantID, n, weight, reps int64) {
	t.Helper()
	res, err := f.h.db.Exec(`INSERT INTO logged_sets (user_id, entry_id, variant_id, set_number) VALUES (?, ?, ?, ?)`, f.u, entryID, variantID, n)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	if _, err := f.h.db.Exec(`INSERT INTO set_segments (logged_set_id, position, weight, reps) VALUES (?, 1, ?, ?)`, id, weight, reps); err != nil {
		t.Fatal(err)
	}
}

func TestStartFromRoutineCopiesItems(t *testing.T) {
	f := newWorkoutFixture(t)
	before, _ := GetRoutine(f.ctx, f.h.db, f.u, f.routine.ID)
	w := f.start(t, true, "2026-11-28")
	if w.RoutineName == nil || *w.RoutineName != "Arms A" || w.FinishedAt != nil || len(w.Entries) != 3 || w.Date != "2026-11-28" {
		t.Fatalf("workout = %+v", w)
	}
	e := w.Entries
	if e[0].Variant == nil || e[0].Variant.ID != f.v1.ID || e[1].Superset == nil || e[1].Superset.ID != f.ss.ID ||
		len(e[1].Superset.Members) != 2 || e[2].Variant.ID != f.v2.ID || e[0].Status != EntryPending || e[0].AdHoc {
		t.Fatalf("entries = %+v", e)
	}
	// Prefilled from the variant's scheme and target load.
	if e[0].Variant.Sets != 3 || *e[0].Variant.Reps != 10 || *e[0].Variant.TargetWeight != 9500 {
		t.Fatalf("plan = %+v", e[0].Variant)
	}
	after, _ := GetRoutine(f.ctx, f.h.db, f.u, f.routine.ID)
	if after.UpdatedAt != before.UpdatedAt {
		t.Fatal("starting a workout changed the routine's updated_at")
	}
}

func TestOneWorkoutInProgressAndResume(t *testing.T) {
	f := newWorkoutFixture(t)
	if cur, err := CurrentWorkout(f.ctx, f.h.db, f.u); err != nil || cur != nil {
		t.Fatalf("current before = %v, %v", cur, err)
	}
	w := f.start(t, false, "2026-11-28")
	if w.RoutineID != nil || w.RoutineName != nil || len(w.Entries) != 0 {
		t.Fatalf("empty workout = %+v", w)
	}
	var re *RuleError
	if _, err := StartWorkout(f.ctx, f.h.db, f.u, &f.routine.ID, "2026-11-28"); !errors.As(err, &re) || re.Code != "workout_in_progress" {
		t.Fatalf("second start = %v", err)
	}
	// Another user can have their own.
	if _, err := StartWorkout(f.ctx, f.h.db, f.other, nil, "2026-11-28"); err != nil {
		t.Fatal(err)
	}
	cur, err := CurrentWorkout(f.ctx, f.h.db, f.u)
	if err != nil || cur == nil || cur.ID != w.ID {
		t.Fatalf("resume = %v, %v", cur, err)
	}
}

func TestStartValidation(t *testing.T) {
	f := newWorkoutFixture(t)
	var ve *ValidationError
	if _, err := StartWorkout(f.ctx, f.h.db, f.u, nil, "2026-13-01"); !errors.As(err, &ve) {
		t.Fatalf("bad date = %v", err)
	}
	other := mustRoutine(t, f.h, f.other, NewRoutine{Name: "Theirs"})
	if _, err := StartWorkout(f.ctx, f.h.db, f.u, &other.ID, "2026-11-28"); !errors.As(err, &ve) {
		t.Fatalf("other user's routine = %v", err)
	}
}

func TestFinishSetsStatusesAndLastDone(t *testing.T) {
	f := newWorkoutFixture(t)
	w := f.start(t, true, "2026-11-27")
	f.rawSet(t, w.Entries[0].ID, f.v1.ID, 1, 9500, 10)
	f.rawSet(t, w.Entries[0].ID, f.v1.ID, 2, 10000, 8)
	done, totals, err := FinishWorkout(f.ctx, f.h.db, f.u, w.ID)
	if err != nil {
		t.Fatal(err)
	}
	if done.FinishedAt == nil || done.Entries[0].Status != EntryDone || done.Entries[1].Status != EntrySkipped || done.Entries[2].Status != EntrySkipped {
		t.Fatalf("finished = %+v", done)
	}
	if totals != (Totals{EntriesDone: 1, EntriesSkipped: 2, Sets: 2, Reps: 18, Volume: 9500*10 + 10000*8}) {
		t.Fatalf("totals = %+v", totals)
	}
	var re *RuleError
	if _, _, err := FinishWorkout(f.ctx, f.h.db, f.u, w.ID); !errors.As(err, &re) || re.Code != "workout_finished" {
		t.Fatalf("finish twice = %v", err)
	}
	// last_done follows finished workouts.
	r, _ := GetRoutine(f.ctx, f.h.db, f.u, f.routine.ID)
	v, _ := GetVariant(f.ctx, f.h.db, f.u, f.v1.ID)
	ex, _ := GetExercise(f.ctx, f.h.db, f.u, f.curl.ID)
	if r.LastDone == nil || *r.LastDone != "2026-11-27" || v.LastDone == nil || ex.LastDone == nil {
		t.Fatalf("last done: routine %v variant %v exercise %v", r.LastDone, v.LastDone, ex.LastDone)
	}
	// The next workout shows last time's sets.
	next := f.start(t, true, "2026-11-28")
	if len(next.Entries[0].LastSets) != 2 || next.Entries[0].LastSets[1].Segments[0].Weight != 10000 || len(next.Entries[2].LastSets) != 0 {
		t.Fatalf("last sets = %+v", next.Entries[0].LastSets)
	}
}

func TestDeleteWorkoutAndTenancy(t *testing.T) {
	f := newWorkoutFixture(t)
	w := f.start(t, true, "2026-11-28")
	f.rawSet(t, w.Entries[0].ID, f.v1.ID, 1, 9500, 10)
	if _, err := GetWorkout(f.ctx, f.h.db, f.other, w.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user get = %v", err)
	}
	if err := DeleteWorkout(f.ctx, f.h.db, f.other, w.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user delete = %v", err)
	}
	if _, _, err := FinishWorkout(f.ctx, f.h.db, f.other, w.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user finish = %v", err)
	}
	if err := DeleteWorkout(f.ctx, f.h.db, f.u, w.ID); err != nil {
		t.Fatal(err)
	}
	if cur, _ := CurrentWorkout(f.ctx, f.h.db, f.u); cur != nil {
		t.Fatal("discarded workout still current")
	}
	// The routine and the variant's target are untouched.
	v, _ := GetVariant(f.ctx, f.h.db, f.u, f.v1.ID)
	if *v.TargetWeight != 9500 {
		t.Fatalf("target = %d", *v.TargetWeight)
	}
	f.start(t, false, "2026-11-28")
}
