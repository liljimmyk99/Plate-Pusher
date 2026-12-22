package domain

import "testing"

// p returns a pointer to v.
func p(v int64) *int64 { return &v }

func TestValidateScheme(t *testing.T) {
	tests := []struct {
		name     string
		tracking string
		s        Scheme
		key      string
		code     string
	}{
		{"straight 3x14", TrackingWeightReps, Scheme{Style: StyleStraight, Sets: 3, Reps: p(14), TargetWeight: p(9500)}, "3x14", ""},
		{"straight BW", TrackingWeightReps, Scheme{Style: StyleStraight, Sets: 4, Reps: p(10), TargetWeight: p(0)}, "4x10", ""},
		{"straight needs reps", TrackingWeightReps, Scheme{Style: StyleStraight, Sets: 3, TargetWeight: p(100)}, "", "invalid_request"},
		{"straight needs weight", TrackingWeightReps, Scheme{Style: StyleStraight, Sets: 3, Reps: p(10)}, "", "invalid_request"},
		{"negative", TrackingWeightReps, Scheme{Style: StyleStraight, Sets: 3, Reps: p(10), TargetWeight: p(-1)}, "", "negative_weight"},
		{"zero sets", TrackingWeightReps, Scheme{Style: StyleStraight, Sets: 0, Reps: p(10), TargetWeight: p(1)}, "", "invalid_request"},
		{"too many sets", TrackingWeightReps, Scheme{Style: StyleStraight, Sets: 100, Reps: p(10), TargetWeight: p(1)}, "", "invalid_request"},
		{"duration", TrackingDuration, Scheme{Style: StyleStraight, Sets: 3, TargetSeconds: p(60)}, "3", ""},
		{"duration needs seconds", TrackingDuration, Scheme{Style: StyleStraight, Sets: 3}, "", "invalid_request"},
		{"duration no reps", TrackingDuration, Scheme{Style: StyleStraight, Sets: 3, Reps: p(10), TargetSeconds: p(60)}, "", "invalid_request"},
		{"duration no weight", TrackingDuration, Scheme{Style: StyleStraight, Sets: 3, TargetSeconds: p(60), TargetWeight: p(0)}, "", "invalid_request"},
		{"falling drop", TrackingWeightReps, Scheme{Style: StyleDrop, Sets: 1, Steps: []Step{{10, 13500, false}, {8, 11500, false}, {6, 9500, false}}}, "1x10>8>6", ""},
		{"rising drop", TrackingWeightReps, Scheme{Style: StyleDrop, Sets: 1, Steps: []Step{{6, 9500, false}, {8, 11500, false}, {10, 13500, false}}}, "1x6>8>10", ""},
		{"mixed drop", TrackingWeightReps, Scheme{Style: StyleDrop, Sets: 2, Steps: []Step{{10, 5000, false}, {10, 5000, false}, {12, 6000, false}}}, "2x10>10>12", ""},
		{"one-step drop", TrackingWeightReps, Scheme{Style: StyleDrop, Sets: 1, Steps: []Step{{10, 5000, false}}}, "", "drop_too_short"},
		{"drop on duration", TrackingDuration, Scheme{Style: StyleDrop, Sets: 1, Steps: []Step{{10, 5000, false}, {8, 4000, false}}}, "", "drop_needs_weight_reps"},
		{"drop negative step", TrackingWeightReps, Scheme{Style: StyleDrop, Sets: 1, Steps: []Step{{10, 5000, false}, {8, -5, false}}}, "", "negative_weight"},
		{"drop with reps", TrackingWeightReps, Scheme{Style: StyleDrop, Sets: 1, Reps: p(10), Steps: []Step{{10, 5000, false}, {8, 4000, false}}}, "", "invalid_request"},
		{"straight with steps", TrackingWeightReps, Scheme{Style: StyleStraight, Sets: 1, Reps: p(10), TargetWeight: p(1), Steps: []Step{{1, 1, false}}}, "", "invalid_request"},
		{"bad style", TrackingWeightReps, Scheme{Style: "pyramid", Sets: 1}, "", "invalid_request"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			key, err := Validate(tt.tracking, tt.s)
			if tt.code == "" {
				if err != nil || key != tt.key {
					t.Fatalf("key = %q, err = %v; want %q", key, err, tt.key)
				}
				return
			}
			if err == nil || err.Code != tt.code {
				t.Fatalf("err = %v, want %s", err, tt.code)
			}
		})
	}
}
