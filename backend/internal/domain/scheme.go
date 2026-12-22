// Package domain holds the core rules of the model, with no HTTP and no SQL
// (backend/AGENTS.md): variant schemes, shorthand, target prompts and name
// similarity.
package domain

import (
	"strconv"
	"strings"
)

// Styles and tracking types (root AGENTS.md §5).
const (
	StyleStraight      = "straight"
	StyleDrop          = "drop"
	TrackingWeightReps = "weight_reps"
	TrackingDuration   = "duration"

	MaxSets      = 99
	MaxReps      = 999
	MaxDropSteps = 10
	// MaxWeight is 10,000 lb in hundredths, a sanity cap.
	MaxWeight = 1_000_000
	// MaxSeconds is 24 hours.
	MaxSeconds = 86_400
)

// Step is one step of a drop set: reps at a target weight (hundredths of a
// pound). A step to failure has ToFailure set and Reps 0.
type Step struct {
	Reps      int64
	Weight    int64
	ToFailure bool
}

// Scheme is a variant's scheme and target load as sent by a client.
type Scheme struct {
	Style         string
	Sets          int64
	Reps          *int64 // straight weight_reps only
	Steps         []Step // drop only
	TargetWeight  *int64 // straight weight_reps only
	TargetSeconds *int64 // straight duration only
	// ToFailure: straight only, with no Reps and no TargetSeconds.
	ToFailure bool
}

// SchemeError is a scheme that breaks a rule. Code is the API error code
// (invalid_request, drop_too_short, drop_needs_weight_reps, negative_weight).
type SchemeError struct {
	Code  string
	Field string
	Issue string
}

// Error returns the field and what is wrong with it.
func (e *SchemeError) Error() string { return e.Field + " " + e.Issue }

// bad returns an invalid_request SchemeError saying what issue the field has.
func bad(field, issue string) *SchemeError {
	return &SchemeError{Code: "invalid_request", Field: field, Issue: issue}
}

// CheckWeight validates w, a weight in hundredths of a pound. It returns nil
// when it is fine, or an error on field: negative_weight below 0,
// invalid_request above MaxWeight.
func CheckWeight(field string, w int64) *SchemeError {
	if w < 0 {
		return &SchemeError{Code: "negative_weight", Field: field, Issue: "can't be negative"}
	}
	if w > MaxWeight {
		return bad(field, "is too large")
	}
	return nil
}

// CheckSeconds validates s, a target duration in seconds. It returns nil from
// 1 second to 24 hours, otherwise an error on field.
func CheckSeconds(field string, s int64) *SchemeError {
	if s < 1 || s > MaxSeconds {
		return bad(field, "must be between 1 second and 24 hours")
	}
	return nil
}

// Validate checks a scheme for an exercise's tracking type and returns its
// canonical key: "3x14" (straight sets × reps), "3" (straight duration sets),
// "3xF" (straight to failure) or "1x10>8>F" (drop: sets, then each step's reps). Drop steps have no
// direction rule; weights and reps may rise, fall or stay the same.
func Validate(tracking string, s Scheme) (string, *SchemeError) {
	if s.Sets < 1 || s.Sets > MaxSets {
		return "", bad("sets", "must be between 1 and 99")
	}
	sets := strconv.FormatInt(s.Sets, 10)
	switch s.Style {
	case StyleStraight:
		if len(s.Steps) > 0 {
			return "", bad("steps", "are only for drop sets")
		}
		switch tracking {
		case TrackingWeightReps:
			switch {
			case s.ToFailure && s.Reps != nil:
				return "", bad("reps", "are not set for sets to failure")
			case !s.ToFailure && (s.Reps == nil || *s.Reps < 1 || *s.Reps > MaxReps):
				return "", bad("reps", "must be between 1 and 999")
			}
			if s.TargetSeconds != nil {
				return "", bad("target_seconds", "is only for duration exercises")
			}
			if s.TargetWeight == nil {
				return "", bad("target_weight", "is required")
			}
			if err := CheckWeight("target_weight", *s.TargetWeight); err != nil {
				return "", err
			}
			if s.ToFailure {
				return sets + "xF", nil
			}
			return sets + "x" + strconv.FormatInt(*s.Reps, 10), nil
		case TrackingDuration:
			if s.Reps != nil {
				return "", bad("reps", "are not used by duration exercises")
			}
			if s.TargetWeight != nil {
				return "", bad("target_weight", "is not used by duration exercises")
			}
			if s.ToFailure {
				if s.TargetSeconds != nil {
					return "", bad("target_seconds", "is not set for sets to failure")
				}
				return sets + "xF", nil
			}
			if s.TargetSeconds == nil {
				return "", bad("target_seconds", "is required")
			}
			if err := CheckSeconds("target_seconds", *s.TargetSeconds); err != nil {
				return "", err
			}
			return sets, nil
		default:
			return "", bad("tracking", "is unknown")
		}
	case StyleDrop:
		if tracking != TrackingWeightReps {
			return "", &SchemeError{Code: "drop_needs_weight_reps", Field: "style", Issue: "drop sets need a weight × reps exercise"}
		}
		if s.ToFailure {
			return "", bad("to_failure", "is set on a drop set's steps")
		}
		if s.Reps != nil || s.TargetWeight != nil || s.TargetSeconds != nil {
			return "", bad("steps", "carry a drop set's reps and weights")
		}
		if len(s.Steps) < 2 {
			return "", &SchemeError{Code: "drop_too_short", Field: "steps", Issue: "need at least two steps"}
		}
		if len(s.Steps) > MaxDropSteps {
			return "", bad("steps", "are at most 10")
		}
		parts := make([]string, len(s.Steps))
		for i, st := range s.Steps {
			if st.ToFailure && st.Reps != 0 {
				return "", bad("steps", "a step to failure has no reps")
			}
			if !st.ToFailure && (st.Reps < 1 || st.Reps > MaxReps) {
				return "", bad("steps", "reps must be between 1 and 999")
			}
			if err := CheckWeight("steps", st.Weight); err != nil {
				return "", err
			}
			parts[i] = strconv.FormatInt(st.Reps, 10)
			if st.ToFailure {
				parts[i] = "F"
			}
		}
		return sets + "x" + strings.Join(parts, ">"), nil
	default:
		return "", bad("style", "must be straight or drop")
	}
}
