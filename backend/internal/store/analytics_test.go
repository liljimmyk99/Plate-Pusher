package store

import (
	"errors"
	"fmt"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// done is a variant with the sets logged for it in workoutWith.
type done struct {
	v    Variant
	sets []NewSet
}

// analyticsFixture adds one exercise per load type to a workout fixture.
type analyticsFixture struct {
	*workoutFixture
	bench, dips, pullup, plank Variant
	n                          int
}

// newAnalyticsFixture returns a workout fixture with a bench, dips, pull-up and
// plank variant added, one per load and tracking type. A setup error fails t.
func newAnalyticsFixture(t *testing.T) *analyticsFixture {
	t.Helper()
	f := &analyticsFixture{workoutFixture: newWorkoutFixture(t)}
	g := groupIDs(t, f.h, f.u)
	// mk creates an exercise called name in the muscle group named group, with
	// this tracking and load, and returns its variation's id.
	mk := func(name, group, tracking, load string) int64 {
		return mustExercise(t, f.h, f.u, NewExercise{Name: name, GroupIDs: []int64{g[group]}, Tracking: tracking, Load: load}).Variations[0].ID
	}
	f.bench = mustVariant(t, f.h, f.u, straight(mk("Bench", "Chest", TrackingWeightReps, LoadWeighted), 3, 10, 13500))
	f.dips = mustVariant(t, f.h, f.u, straight(mk("Dips", "Chest", TrackingWeightReps, LoadBodyweight), 3, 10, 0))
	f.pullup = mustVariant(t, f.h, f.u, straight(mk("Pull-up", "Back", TrackingWeightReps, LoadAssisted), 3, 8, 5000))
	sec := int64(60)
	f.plank = mustVariant(t, f.h, f.u, VariantSpec{VariationID: mk("Plank", "Legs", TrackingDuration, LoadWeighted),
		Scheme: domain.Scheme{Style: domain.StyleStraight, Sets: 3, TargetSeconds: &sec}})
	return f
}

// workoutWith logs a finished workout of items on date, through a new routine
// with one item for each, and returns it. An error fails t.
func (f *analyticsFixture) workoutWith(t *testing.T, date string, items ...done) Workout {
	t.Helper()
	f.n++
	in := make([]ItemInput, len(items))
	for i, d := range items {
		in[i] = item(d.v)
	}
	r := mustRoutine(t, f.h, f.u, NewRoutine{Name: fmt.Sprintf("R%d", f.n), Items: in})
	w, err := StartWorkout(f.ctx, f.h.db, f.u, &r.ID, date)
	if err != nil {
		t.Fatal(err)
	}
	for i, d := range items {
		for _, s := range d.sets {
			f.log(t, w, i, s)
		}
	}
	w, _, err = FinishWorkout(f.ctx, f.h.db, f.u, w.ID)
	if err != nil {
		t.Fatal(err)
	}
	return w
}

func TestVolumeRulesPerLoadType(t *testing.T) {
	f := newAnalyticsFixture(t)
	w := f.workoutWith(t, "2026-11-25",
		done{f.bench, []NewSet{segs(reps(13500, 10)), segs(reps(13500, 8))}},      // 2,430,000 vol, 18 reps
		done{f.dips, []NewSet{segs(reps(0, 12)), segs(reps(2500, 10))}},           // only added weight: 25,000; 22 reps
		done{f.pullup, []NewSet{segs(reps(5000, 8))}},                             // reps only
		done{f.plank, []NewSet{segs(secs(60)), segs(secs(45))}},                   // neither
		done{f.v1, []NewSet{segs(reps(10000, 10), reps(8000, 8), reps(6000, 6))}}, // drop set: 1,000,000+640,000+360,000
	)
	tot := TotalsOf(w)
	wantVol := int64(13500*18 + 2500*10 + 10000*10 + 8000*8 + 6000*6)
	if tot.Reps != 18+22+8+24 || tot.Volume != wantVol || tot.Sets != 8 {
		t.Fatalf("totals = %+v, want reps 72 volume %d sets 8", tot, wantVol)
	}
	a, err := Weekly(f.ctx, f.h.db, f.u, "2026-11-23", "2026-11-29")
	if err != nil {
		t.Fatal(err)
	}
	if len(a.Workouts) != 1 || a.Workouts[0].Volume != wantVol || a.Workouts[0].Reps != 72 || a.Workouts[0].Sets != 8 {
		t.Fatalf("workouts = %+v", a.Workouts)
	}
	if len(a.Weeks) != 1 || fmt.Sprint(noMG(a.Weeks)[0]) != fmt.Sprint(WeekTotals{Start: "2026-11-23", End: "2026-11-29", Workouts: 1, Sets: 8, Reps: 72, Volume: wantVol}) {
		t.Fatalf("weeks = %+v", a.Weeks)
	}
}

func TestWeeklyAcrossAYearBoundaryAndEmptyWeeks(t *testing.T) {
	f := newAnalyticsFixture(t)
	one := done{f.bench, []NewSet{segs(reps(10000, 5))}}
	f.workoutWith(t, "2025-12-29", one) // Monday
	f.workoutWith(t, "2026-01-04", one) // Sunday, same week
	f.workoutWith(t, "2026-01-19", one)
	empty := f.start(t, false, "2026-01-20") // finished with no sets
	if _, _, err := FinishWorkout(f.ctx, f.h.db, f.u, empty.ID); err != nil {
		t.Fatal(err)
	}
	f.start(t, false, "2026-01-21") // in progress: not counted
	a, err := Weekly(f.ctx, f.h.db, f.u, "2025-12-31", "2026-01-21")
	if err != nil {
		t.Fatal(err)
	}
	// The range starts mid-week: the week is listed but the Monday workout is outside the range.
	want := []WeekTotals{
		{Start: "2025-12-29", End: "2026-01-04", Workouts: 1, Sets: 1, Reps: 5, Volume: 50000},
		{Start: "2026-01-05", End: "2026-01-11"},
		{Start: "2026-01-12", End: "2026-01-18"},
		{Start: "2026-01-19", End: "2026-01-25", Workouts: 2, Sets: 1, Reps: 5, Volume: 50000},
	}
	if fmt.Sprint(noMG(a.Weeks)) != fmt.Sprint(want) {
		t.Fatalf("weeks = %+v\nwant %+v", a.Weeks, want)
	}
	if len(a.Workouts) != 3 || a.Workouts[2].Sets != 0 || a.Workouts[2].RoutineName != nil {
		t.Fatalf("workouts = %+v", a.Workouts)
	}
}

func TestWeeklyRangeAndTenancy(t *testing.T) {
	f := newAnalyticsFixture(t)
	f.workoutWith(t, "2026-11-25", done{f.bench, []NewSet{segs(reps(10000, 5))}})
	var ve *ValidationError
	for _, r := range [][2]string{{"2026-11-30", "2026-11-01"}, {"2019-01-01", "2026-11-01"}, {"bad", "2026-11-01"}} {
		if _, err := Weekly(f.ctx, f.h.db, f.u, r[0], r[1]); !asValidation(err, &ve) {
			t.Fatalf("range %v = %v", r, err)
		}
	}
	a, err := Weekly(f.ctx, f.h.db, f.other, "2026-11-23", "2026-11-29")
	if err != nil || len(a.Workouts) != 0 || a.Weeks[0].Volume != 0 {
		t.Fatalf("other user = %+v, %v", a, err)
	}
}

// asValidation reports whether err is a ValidationError, storing it in ve when
// it is.
func asValidation(err error, ve **ValidationError) bool { return errors.As(err, ve) }

// noMG returns a copy of ws without the muscle-group breakdown, so weeks compare
// as values.
func noMG(ws []WeekTotals) []WeekTotals {
	out := make([]WeekTotals, len(ws))
	for i, w := range ws {
		w.MuscleGroups = nil
		out[i] = w
	}
	return out
}

func TestMuscleGroupVolumeFullCredit(t *testing.T) {
	f := newAnalyticsFixture(t)
	g := groupIDs(t, f.h, f.u)
	row := mustExercise(t, f.h, f.u, NewExercise{Name: "Row", GroupIDs: []int64{g["Back"], g["Arms"], g["Shoulders"]}})
	rv := mustVariant(t, f.h, f.u, straight(row.Variations[0].ID, 3, 10, 10000))
	f.workoutWith(t, "2026-11-24",
		done{rv, []NewSet{segs(reps(10000, 10)), segs(reps(10000, 8))}},
		done{f.bench, []NewSet{segs(reps(13500, 5))}},
		done{f.pullup, []NewSet{segs(reps(5000, 8))}}, // Back, assisted: reps, no volume
		done{f.plank, []NewSet{segs(secs(60))}},       // Legs: a set, no reps or volume
	)
	// Deprecating a group later keeps it in past weeks.
	if _, err := SetMuscleGroupDeprecated(f.ctx, f.h.db, f.u, g["Back"], true); err != nil {
		t.Fatal(err)
	}
	a, err := Weekly(f.ctx, f.h.db, f.u, "2026-11-23", "2026-11-29")
	if err != nil {
		t.Fatal(err)
	}
	got := ""
	for _, m := range a.Weeks[0].MuscleGroups {
		got += fmt.Sprintf("%s(dep=%v) sets=%d reps=%d vol=%d; ", m.Name, m.Deprecated, m.Sets, m.Reps, m.Volume)
	}
	// The three-group Row adds all of itself to Back, Shoulders and Arms.
	want := "Legs(dep=false) sets=1 reps=0 vol=0; Chest(dep=false) sets=1 reps=5 vol=67500; Back(dep=true) sets=3 reps=26 vol=180000; " +
		"Shoulders(dep=false) sets=2 reps=18 vol=180000; Arms(dep=false) sets=2 reps=18 vol=180000; "
	if got != want {
		t.Fatalf("muscle groups\n got %s\nwant %s", got, want)
	}
	// The week counts each set once.
	if w := noMG(a.Weeks)[0]; fmt.Sprint(w) != fmt.Sprint(WeekTotals{Start: "2026-11-23", End: "2026-11-29", Workouts: 1, Sets: 5, Reps: 31, Volume: 247500}) {
		t.Fatalf("week = %+v", w)
	}
}
