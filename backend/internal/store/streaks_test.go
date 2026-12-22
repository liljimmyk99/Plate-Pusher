package store

import (
	"fmt"
	"testing"
)

// freq returns the user's frequency and streaks over n weeks, with today as the
// local date. An error fails t.
func (f *analyticsFixture) freq(t *testing.T, today string, n int) Frequency {
	t.Helper()
	fr, err := GetFrequency(f.ctx, f.h.db, f.u, today, n)
	if err != nil {
		t.Fatal(err)
	}
	return fr
}

// times finishes one workout of the fixture's routine on each of dates. An error
// fails t.
func (f *analyticsFixture) times(t *testing.T, dates ...string) {
	t.Helper()
	for _, d := range dates {
		f.finished(t, true, d)
	}
}

func TestGoalStreakAndTheCurrentWeek(t *testing.T) {
	f := newAnalyticsFixture(t)
	if err := SetWeeklyGoal(f.ctx, f.h.db, f.u, 2); err != nil {
		t.Fatal(err)
	}
	f.times(t, "2026-10-12", "2026-10-14", // a qualifying week before a gap
		"2026-11-02", "2026-11-03", "2026-11-09", "2026-11-15", "2026-11-16", "2026-11-22",
		"2026-11-24") // the current week (Mon 23 – Sun 29), below goal
	fr := f.freq(t, "2026-11-25", 4)
	if fr.GoalStreak != 3 || fr.Goal != 2 {
		t.Fatalf("below goal this week: streak %d", fr.GoalStreak)
	}
	if fmt.Sprint(fr.Weeks) != "[{2026-11-02 2026-11-08 2 2} {2026-11-09 2026-11-15 2 2} {2026-11-16 2026-11-22 2 2} {2026-11-23 2026-11-29 1 1}]" {
		t.Fatalf("weeks = %v", fr.Weeks)
	}
	if fr.ThisWeek.Workouts != 1 || fr.ThisWeek.Start != "2026-11-23" {
		t.Fatalf("this week = %+v", fr.ThisWeek)
	}
	// Sunday is still the same week.
	if fr := f.freq(t, "2026-11-29", 4); fr.GoalStreak != 3 {
		t.Fatalf("Sunday: streak %d", fr.GoalStreak)
	}
	// Two workouts on one day: two workouts, one day trained.
	f.times(t, "2026-11-24")
	fr = f.freq(t, "2026-11-25", 1)
	if fr.GoalStreak != 4 || fr.ThisWeek.Workouts != 2 || fr.ThisWeek.DaysTrained != 1 {
		t.Fatalf("goal met this week: %+v", fr)
	}
	// The next Monday, a new week below goal: the streak holds at 4.
	if fr := f.freq(t, "2026-11-30", 1); fr.GoalStreak != 4 || fr.ThisWeek.Workouts != 0 {
		t.Fatalf("next Monday: %+v", fr)
	}
	// A week below goal breaks it: a week later, last week (Nov 30) had none.
	if fr := f.freq(t, "2026-12-07", 1); fr.GoalStreak != 0 {
		t.Fatalf("after an empty week: streak %d", fr.GoalStreak)
	}
	// Raising the goal applies to every week.
	if err := SetWeeklyGoal(f.ctx, f.h.db, f.u, 3); err != nil {
		t.Fatal(err)
	}
	if fr := f.freq(t, "2026-11-25", 1); fr.GoalStreak != 0 {
		t.Fatalf("goal 3: streak %d", fr.GoalStreak)
	}
}

func TestGoalStreakAcrossAYearBoundary(t *testing.T) {
	f := newAnalyticsFixture(t)
	if err := SetWeeklyGoal(f.ctx, f.h.db, f.u, 2); err != nil {
		t.Fatal(err)
	}
	f.times(t, "2025-12-22", "2025-12-23", "2025-12-29", "2026-01-04", "2026-01-05", "2026-01-06")
	if fr := f.freq(t, "2026-01-07", 3); fr.GoalStreak != 3 || fr.Weeks[0].Start != "2025-12-22" {
		t.Fatalf("year boundary: %+v", fr)
	}
	// Future-dated workouts never count toward today's streak.
	f.times(t, "2026-01-12", "2026-01-13")
	if fr := f.freq(t, "2026-01-07", 1); fr.GoalStreak != 3 {
		t.Fatalf("future workouts: streak %d", fr.GoalStreak)
	}
	var ve *ValidationError
	if _, err := GetFrequency(f.ctx, f.h.db, f.u, "2026-1-7", 1); !asValidation(err, &ve) {
		t.Fatalf("bad today = %v", err)
	}
}

func TestMuscleGroupStreaksFullCredit(t *testing.T) {
	f := newAnalyticsFixture(t)
	g := groupIDs(t, f.h, f.u)
	row := mustExercise(t, f.h, f.u, NewExercise{Name: "Row", GroupIDs: []int64{g["Back"], g["Shoulders"]}})
	rv := mustVariant(t, f.h, f.u, straight(row.Variations[0].ID, 3, 10, 10000))
	f.times(t, "2026-11-10", "2026-11-17") // Curl: Arms, the last two weeks
	f.workoutWith(t, "2026-11-24", done{f.bench, []NewSet{segs(reps(13500, 5))}}, done{rv, []NewSet{segs(reps(10000, 10))}})
	f.workoutWith(t, "2026-11-03", done{f.bench, []NewSet{segs(reps(13500, 5))}})
	// Deprecated groups are listed only with a streak.
	if _, err := SetMuscleGroupDeprecated(f.ctx, f.h.db, f.u, g["Cardio"], true); err != nil {
		t.Fatal(err)
	}
	fr := f.freq(t, "2026-11-26", 1)
	got := ""
	for _, m := range fr.MuscleGroupStreaks {
		last := "-"
		if m.LastTrained != nil {
			last = *m.LastTrained
		}
		got += fmt.Sprintf("%s %d %v %s; ", m.Name, m.Streak, m.TrainedThisWeek, last)
	}
	// Row trains Back and Shoulders alike (full credit).
	want := "Legs 0 false -; Chest 1 true 2026-11-24; Back 1 true 2026-11-24; Shoulders 1 true 2026-11-24; Arms 2 false 2026-11-17; "
	if got != want {
		t.Fatalf("muscle-group streaks\n got %s\nwant %s", got, want)
	}
	if other, _ := GetFrequency(f.ctx, f.h.db, f.other, "2026-11-26", 1); other.GoalStreak != 0 || other.ThisWeek.Workouts != 0 {
		t.Fatalf("other user = %+v", other)
	}
}
