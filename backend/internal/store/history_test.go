package store

import (
	"strconv"
	"testing"
)

// finished starts a workout on date, from the fixture's routine or empty when
// routine is false, and finishes it. With the routine it logs one set on the
// first entry. It returns the finished workout; an error fails t.
func (f *workoutFixture) finished(t *testing.T, routine bool, date string) Workout {
	t.Helper()
	w := f.start(t, routine, date)
	if routine {
		f.log(t, w, 0, segs(reps(9500, 10)))
	}
	done, _, err := FinishWorkout(f.ctx, f.h.db, f.u, w.ID)
	if err != nil {
		t.Fatal(err)
	}
	return done
}

func TestHistoryByWeekAcrossAYearBoundary(t *testing.T) {
	f := newWorkoutFixture(t)
	// Monday 2025-12-29 to Sunday 2026-01-04 is one week.
	a := f.finished(t, true, "2025-12-29")
	b := f.finished(t, false, "2026-01-04")
	c := f.finished(t, true, "2026-01-05")
	f.start(t, true, "2026-01-06") // in progress: not history
	if err := SetWeeklyGoal(f.ctx, f.h.db, f.u, 2); err != nil {
		t.Fatal(err)
	}
	p, err := ListWorkouts(f.ctx, f.h.db, f.u, HistoryFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Items) != 3 || p.Items[0].ID != c.ID || p.Items[2].ID != a.ID || p.NextCursor != nil {
		t.Fatalf("items = %+v", p.Items)
	}
	if p.Items[1].WeekStart != "2025-12-29" || p.Items[0].WeekStart != "2026-01-05" || p.Items[1].RoutineName != nil {
		t.Fatalf("weeks of items = %s %s", p.Items[0].WeekStart, p.Items[1].WeekStart)
	}
	if p.Items[0].SetCount != 1 || p.Items[0].EntryCount != 1 {
		t.Fatalf("counts = %+v", p.Items[0])
	}
	want := []WeekProgress{{Start: "2026-01-05", End: "2026-01-11", Workouts: 1, Goal: 2}, {Start: "2025-12-29", End: "2026-01-04", Workouts: 2, Goal: 2}}
	if len(p.Weeks) != 2 || p.Weeks[0] != want[0] || p.Weeks[1] != want[1] {
		t.Fatalf("weeks = %+v", p.Weeks)
	}

	// Filters: empty workouts only; the week still counts every workout.
	none := "none"
	p, _ = ListWorkouts(f.ctx, f.h.db, f.u, HistoryFilter{RoutineID: &none})
	if len(p.Items) != 1 || p.Items[0].ID != b.ID || p.Weeks[0].Workouts != 2 {
		t.Fatalf("empty filter = %+v %+v", p.Items, p.Weeks)
	}
	rid := strconv.FormatInt(f.routine.ID, 10)
	from, to := "2026-01-01", "2026-01-05"
	p, _ = ListWorkouts(f.ctx, f.h.db, f.u, HistoryFilter{RoutineID: &rid, From: &from, To: &to})
	if len(p.Items) != 1 || p.Items[0].ID != c.ID {
		t.Fatalf("routine + range = %+v", p.Items)
	}

	// Paging.
	p, _ = ListWorkouts(f.ctx, f.h.db, f.u, HistoryFilter{Limit: 2})
	if len(p.Items) != 2 || p.NextCursor == nil {
		t.Fatalf("page 1 = %+v", p)
	}
	p, _ = ListWorkouts(f.ctx, f.h.db, f.u, HistoryFilter{Limit: 2, Cursor: p.NextCursor})
	if len(p.Items) != 1 || p.Items[0].ID != a.ID || p.NextCursor != nil {
		t.Fatalf("page 2 = %+v", p)
	}
	bad := "nope"
	_, err = ListWorkouts(f.ctx, f.h.db, f.u, HistoryFilter{Cursor: &bad})
	wantInvalid(t, err)

	// Another user sees nothing.
	p, _ = ListWorkouts(f.ctx, f.h.db, f.other, HistoryFilter{})
	if len(p.Items) != 0 {
		t.Fatal("tenancy")
	}
}

func TestEditAndDeletePastWorkout(t *testing.T) {
	f := newWorkoutFixture(t)
	w := f.finished(t, true, "2026-11-20")
	got, err := UpdateWorkout(f.ctx, f.h.db, f.u, w.ID, str("2026-11-21"), true, str(" felt strong "))
	if err != nil || got.Date != "2026-11-21" || *got.Notes != "felt strong" {
		t.Fatalf("update = %+v %v", got, err)
	}
	_, err = UpdateWorkout(f.ctx, f.h.db, f.u, w.ID, str("21/11/2026"), false, nil)
	wantInvalid(t, err)
	if _, err := UpdateWorkout(f.ctx, f.h.db, f.other, w.ID, nil, true, nil); err != ErrNotFound {
		t.Fatalf("other user = %v", err)
	}
	// Editing a set in history never changes the target.
	e, err := UpdateSet(f.ctx, f.h.db, f.u, w.ID, got.Entries[0].ID, got.Entries[0].Sets[0].ID, []Segment{reps(20000, 3)})
	if err != nil || len(e.Prompts) != 1 {
		t.Fatalf("edit = %v %+v", err, e.Prompts)
	}
	if v := f.target(t, f.v1.ID); *v.TargetWeight != 9500 {
		t.Fatal("history edit changed the target")
	}
	if err := DeleteWorkout(f.ctx, f.h.db, f.u, w.ID); err != nil {
		t.Fatal(err)
	}
	r, _ := GetRoutine(f.ctx, f.h.db, f.u, f.routine.ID)
	if r.LastDone != nil {
		t.Fatalf("last done after delete = %v", *r.LastDone)
	}
}

func TestSuggestedFollowsFinishedWorkouts(t *testing.T) {
	f := newWorkoutFixture(t)
	other := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Arms B", Items: []ItemInput{item(f.v2)}})
	// suggested returns the id of the routine marked Suggested, or 0 when none
	// is.
	suggested := func() int64 {
		t.Helper()
		rs, err := ListRoutines(f.ctx, f.h.db, f.u)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range rs {
			if r.Suggested {
				return r.ID
			}
		}
		return 0
	}
	if suggested() != f.routine.ID {
		t.Fatal("never-done routines: the first in order is suggested")
	}
	w := f.start(t, true, "2026-11-20")
	if suggested() != f.routine.ID {
		t.Fatal("a workout in progress doesn't count as done")
	}
	if _, _, err := FinishWorkout(f.ctx, f.h.db, f.u, w.ID); err != nil {
		t.Fatal(err)
	}
	if suggested() != other.ID {
		t.Fatal("after finishing, the never-done routine is suggested")
	}
}
