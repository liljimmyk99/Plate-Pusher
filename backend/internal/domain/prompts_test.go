package domain

import (
	"reflect"
	"testing"
)

// r returns a segment of n reps at weight w (hundredths of a pound).
func r(w, n int64) Seg { return Seg{Weight: w, Reps: &n} }

// d returns a timed segment of s seconds with no weight.
func d(s int64) Seg { return Seg{Seconds: &s} }

// p64 returns a pointer to v.
func p64(v int64) *int64 { return &v }

func TestWorkingWeight(t *testing.T) {
	sets := [][]Seg{{r(9500, 10)}, {r(10000, 8), r(8000, 6)}, {r(9000, 10)}}
	if w, ok := WorkingWeight(LoadWeighted, sets); !ok || w != 10000 {
		t.Fatalf("weighted = %d", w)
	}
	if w, ok := WorkingWeight(LoadBodyweight, sets); !ok || w != 10000 {
		t.Fatalf("bodyweight = %d", w)
	}
	// Assisted: the least assistance is best.
	if w, ok := WorkingWeight(LoadAssisted, sets); !ok || w != 9000 {
		t.Fatalf("assisted = %d", w)
	}
	// An unplanned drop counts by its first segment, not its lighter ones.
	if w, _ := WorkingWeight(LoadAssisted, [][]Seg{{r(5000, 8), r(1000, 4)}}); w != 5000 {
		t.Fatalf("assisted drop = %d", w)
	}
	if _, ok := WorkingWeight(LoadWeighted, nil); ok {
		t.Fatal("no sets has a working weight")
	}
}

func TestTargetPrompt(t *testing.T) {
	cases := []struct {
		name string
		plan Plan
		sets [][]Seg
		want *Prompt
	}{
		{"weighted heavier", Plan{Style: StyleStraight, Tracking: TrackingWeightReps, Load: LoadWeighted, Weight: p64(13500)},
			[][]Seg{{r(13500, 10)}, {r(14000, 8)}}, &Prompt{Style: StyleStraight, CurrentWeight: p64(13500), LoggedWeight: p64(14000)}},
		{"weighted lighter", Plan{Style: StyleStraight, Tracking: TrackingWeightReps, Load: LoadWeighted, Weight: p64(13500)},
			[][]Seg{{r(12500, 10)}}, &Prompt{Style: StyleStraight, CurrentWeight: p64(13500), LoggedWeight: p64(12500)}},
		{"weighted as planned", Plan{Style: StyleStraight, Tracking: TrackingWeightReps, Load: LoadWeighted, Weight: p64(13500)},
			[][]Seg{{r(13500, 10)}, {r(13500, 7)}}, nil},
		{"unplanned drop counts as straight", Plan{Style: StyleStraight, Tracking: TrackingWeightReps, Load: LoadWeighted, Weight: p64(13500)},
			[][]Seg{{r(13500, 10), r(9500, 8)}}, nil},
		{"bodyweight added weight", Plan{Style: StyleStraight, Tracking: TrackingWeightReps, Load: LoadBodyweight, Weight: p64(0)},
			[][]Seg{{r(0, 12)}, {r(2500, 8)}}, &Prompt{Style: StyleStraight, CurrentWeight: p64(0), LoggedWeight: p64(2500)}},
		{"assisted less assistance", Plan{Style: StyleStraight, Tracking: TrackingWeightReps, Load: LoadAssisted, Weight: p64(5000)},
			[][]Seg{{r(5000, 8)}, {r(4000, 6)}}, &Prompt{Style: StyleStraight, CurrentWeight: p64(5000), LoggedWeight: p64(4000)}},
		{"assisted as planned", Plan{Style: StyleStraight, Tracking: TrackingWeightReps, Load: LoadAssisted, Weight: p64(5000)},
			[][]Seg{{r(5000, 8)}, {r(6000, 6)}}, nil},
		{"duration longer", Plan{Style: StyleStraight, Tracking: TrackingDuration, Load: LoadWeighted, Seconds: p64(60)},
			[][]Seg{{d(60)}, {d(75)}}, &Prompt{Style: StyleStraight, CurrentSeconds: p64(60), LoggedSeconds: p64(75)}},
		{"duration as planned", Plan{Style: StyleStraight, Tracking: TrackingDuration, Load: LoadWeighted, Seconds: p64(60)},
			[][]Seg{{d(60)}, {d(45)}}, nil},
		{"drop changed", Plan{Style: StyleDrop, Tracking: TrackingWeightReps, Load: LoadWeighted, Steps: []int64{13500, 11500, 9500}},
			[][]Seg{{r(14000, 10), r(11500, 8), r(9000, 6)}, {r(1, 1), r(1, 1), r(1, 1)}},
			&Prompt{Style: StyleDrop, CurrentSteps: []int64{13500, 11500, 9500}, LoggedSteps: []int64{14000, 11500, 9000}}},
		{"drop rising steps", Plan{Style: StyleDrop, Tracking: TrackingWeightReps, Load: LoadWeighted, Steps: []int64{9500, 11500}},
			[][]Seg{{r(10000, 10), r(12000, 8)}},
			&Prompt{Style: StyleDrop, CurrentSteps: []int64{9500, 11500}, LoggedSteps: []int64{10000, 12000}}},
		{"drop as planned", Plan{Style: StyleDrop, Tracking: TrackingWeightReps, Load: LoadWeighted, Steps: []int64{9500, 11500}},
			[][]Seg{{r(9500, 10), r(11500, 8)}, {r(5000, 1), r(5000, 1)}}, nil},
		{"drop with another step count", Plan{Style: StyleDrop, Tracking: TrackingWeightReps, Load: LoadWeighted, Steps: []int64{9500, 11500}},
			[][]Seg{{r(9500, 10)}}, nil},
		{"nothing logged", Plan{Style: StyleStraight, Tracking: TrackingWeightReps, Load: LoadWeighted, Weight: p64(100)}, nil, nil},
	}
	for _, c := range cases {
		got := TargetPrompt(c.plan, c.sets)
		if !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %+v, want %+v", c.name, got, c.want)
		}
	}
}
