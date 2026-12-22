package domain

// Target prompts (root AGENTS.md §5): when a variant is completed in a
// workout and what was lifted differs from its target load, ask whether to
// update the target. The answer only decides the target; logged weights are
// always kept, and a prompt never changes the scheme.

// Load types (root AGENTS.md §5).
const (
	LoadWeighted   = "weighted"
	LoadBodyweight = "bodyweight"
	LoadAssisted   = "assisted"
)

// Seg is one logged segment.
type Seg struct {
	Weight  int64
	Reps    *int64
	Seconds *int64
	// ToFailure: done until no more were possible; the count may be nil.
	ToFailure bool
}

// Plan is a variant's style, tracking, load type and current target load.
type Plan struct {
	Style    string
	Tracking string
	Load     string
	Weight   *int64  // straight weight × reps
	Seconds  *int64  // straight duration
	Steps    []int64 // drop: each step's target weight
}

// Prompt is a difference between what was logged and the target load. For
// straight weight × reps, the weights; for duration, the seconds; for drop,
// the step weights.
type Prompt struct {
	Style          string
	CurrentWeight  *int64
	LoggedWeight   *int64
	CurrentSeconds *int64
	LoggedSeconds  *int64
	CurrentSteps   []int64
	LoggedSteps    []int64
}

// WorkingWeight returns the best first-segment weight across the sets: the
// heaviest, or the least assistance when load is assisted. An unplanned drop
// counts by its first segment. ok is false with no sets.
func WorkingWeight(load string, sets [][]Seg) (w int64, ok bool) {
	for _, s := range sets {
		if len(s) == 0 {
			continue
		}
		v := s[0].Weight
		switch {
		case !ok:
			w, ok = v, true
		case load == LoadAssisted && v < w:
			w = v
		case load != LoadAssisted && v > w:
			w = v
		}
	}
	return w, ok
}

// LongestDuration returns the longest first-segment duration across the sets,
// in seconds. ok is false when no set has one.
func LongestDuration(sets [][]Seg) (d int64, ok bool) {
	for _, s := range sets {
		if len(s) == 0 || s[0].Seconds == nil {
			continue
		}
		if !ok || *s[0].Seconds > d {
			d, ok = *s[0].Seconds, true
		}
	}
	return d, ok
}

// TargetPrompt compares the sets logged for one variant in one entry with p,
// its plan and target load. It returns the prompt, or nil when they match (or
// nothing comparable was logged).
func TargetPrompt(p Plan, sets [][]Seg) *Prompt {
	switch {
	case p.Style == StyleDrop:
		// The first logged set's step weights against the target steps; a
		// prompt needs the same number of steps, since the scheme is fixed.
		if len(sets) == 0 || len(sets[0]) != len(p.Steps) {
			return nil
		}
		logged := make([]int64, len(sets[0]))
		same := true
		for i, g := range sets[0] {
			logged[i] = g.Weight
			same = same && g.Weight == p.Steps[i]
		}
		if same {
			return nil
		}
		return &Prompt{Style: StyleDrop, CurrentSteps: append([]int64(nil), p.Steps...), LoggedSteps: logged}
	case p.Tracking == TrackingDuration:
		d, ok := LongestDuration(sets)
		if !ok || p.Seconds == nil || d == *p.Seconds {
			return nil
		}
		cur := *p.Seconds
		return &Prompt{Style: StyleStraight, CurrentSeconds: &cur, LoggedSeconds: &d}
	default:
		w, ok := WorkingWeight(p.Load, sets)
		if !ok || p.Weight == nil || w == *p.Weight {
			return nil
		}
		cur := *p.Weight
		return &Prompt{Style: StyleStraight, CurrentWeight: &cur, LoggedWeight: &w}
	}
}
