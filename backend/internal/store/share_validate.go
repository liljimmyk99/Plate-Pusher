package store

import (
	"fmt"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// shareScheme turns v, a variant in the file, into a scheme the app's own
// rules check (domain.Validate), so a share can't hold a scheme the app can't
// make. path is its place in the file, for errors, and tracking its
// variation's tracking type. With weights off a placeholder weight stands in,
// and a weight that is present is an error. It returns the scheme and its key.
func shareScheme(path, tracking string, v ShareVariant, weights bool) (domain.Scheme, string, error) {
	sc := domain.Scheme{Style: v.Style, Sets: v.Sets, Reps: v.Reps, ToFailure: v.ToFailure, TargetSeconds: v.TargetSeconds, TargetWeight: v.TargetWeight}
	// weight reads a weight that must be there with weights and absent without.
	weight := func(p string, w *int64) (int64, error) {
		switch {
		case weights && w == nil:
			return 0, badShare(p, "is required when the file includes weights")
		case !weights && w != nil:
			return 0, badShare(p, "must be null when weights are left out")
		case w == nil:
			return 0, nil
		}
		return *w, nil
	}
	switch {
	case v.Style == domain.StyleDrop:
		sc.Reps, sc.TargetWeight = nil, nil
		if v.Reps != nil {
			return sc, "", badShare(path+".reps", "is not used by drop sets")
		}
		if v.TargetWeight != nil {
			return sc, "", badShare(path+".target_weight", "is not used by drop sets")
		}
		for i, st := range v.Steps {
			w, err := weight(fmt.Sprintf("%s.steps[%d].target_weight", path, i), st.TargetWeight)
			if err != nil {
				return sc, "", err
			}
			d := domain.Step{Weight: w, ToFailure: st.ToFailure}
			if st.Reps != nil {
				d.Reps = *st.Reps
			}
			sc.Steps = append(sc.Steps, d)
		}
	case v.Style == domain.StyleStraight && tracking == domain.TrackingWeightReps:
		w, err := weight(path+".target_weight", v.TargetWeight)
		if err != nil {
			return sc, "", err
		}
		sc.TargetWeight = &w
		if len(v.Steps) > 0 {
			return sc, "", badShare(path+".steps", "are only for drop sets")
		}
	case v.Style == domain.StyleStraight:
		if v.TargetWeight != nil {
			return sc, "", badShare(path+".target_weight", "is not used by duration exercises")
		}
		if len(v.Steps) > 0 {
			return sc, "", badShare(path+".steps", "are only for drop sets")
		}
	}
	key, serr := domain.Validate(tracking, sc)
	if serr != nil {
		return sc, "", badShare(path+"."+serr.Field, "%s", serr.Issue)
	}
	return sc, key, nil
}

type shareVarInfo struct {
	tracking, load string
	superset       string // the superset ref that holds it, if any
}

// upgradeShare moves f, a version 1 file, into the version 2 shape, the way
// migration 0012 moved the library: the exercise's tracking and load go to
// every variation, its notes come before each variation's own, its primary and
// secondary groups become its equal groups, a variation's own groups it lacks
// become extras, and an only variation named "Standard" loses its name. A
// version 2 file is left alone. It returns 400 invalid_share when a variation
// has secondary groups but no primary.
func upgradeShare(f *ShareFile) error {
	if f.Version != 1 {
		return nil
	}
	for ei := range f.Exercises {
		e := &f.Exercises[ei]
		e.MuscleGroups = append([]string{e.PrimaryGroup}, e.SecondaryGroups...)
		has := map[string]bool{}
		for _, g := range e.MuscleGroups {
			has[lc(g)] = true
		}
		for vi := range e.Variations {
			va := &e.Variations[vi]
			va.Tracking, va.Load = e.Tracking, e.Load
			switch {
			case e.Notes == nil:
			case va.Notes == nil || *va.Notes == *e.Notes:
				va.Notes = e.Notes
			default:
				n := *e.Notes + "\n\n" + *va.Notes
				va.Notes = &n
			}
			va.ExtraGroups = []string{}
			if va.PrimaryGroup == nil && len(va.SecondaryGroups) > 0 {
				return badShare(fmt.Sprintf("exercises[%d].variations[%d].secondary_groups", ei, vi), "needs a primary_group")
			}
			if va.PrimaryGroup != nil {
				for _, g := range append([]string{*va.PrimaryGroup}, va.SecondaryGroups...) {
					if !has[lc(g)] {
						va.ExtraGroups = append(va.ExtraGroups, g)
					}
				}
			}
			va.PrimaryGroup, va.SecondaryGroups = nil, nil
		}
		if len(e.Variations) == 1 && e.Variations[0].Name != nil && lc(*e.Variations[0].Name) == "standard" {
			e.Variations[0].Name = nil
		}
		e.Tracking, e.Load, e.PrimaryGroup, e.SecondaryGroups, e.Notes = "", "", "", nil, nil
	}
	f.Version = ShareVersion
	return nil
}

// ValidateShare checks every field of the share file f, after moving a version
// 1 file into the version 2 shape in place. It reads nothing but the file. It
// returns nil, or 400 invalid_share with a field path.
func ValidateShare(f *ShareFile) error {
	if f.Format != ShareFormat {
		return badShare("format", "must be %s", ShareFormat)
	}
	if f.Version != 1 && f.Version != ShareVersion {
		return badShare("version", "must be 1 or %d", ShareVersion)
	}
	if err := upgradeShare(f); err != nil {
		return err
	}
	switch f.Kind {
	case ShareRoutineKind, ShareExerciseKind, ShareWorkoutKind, ShareLibraryKind:
	default:
		return badShare("kind", "must be routine, exercise, workout or library")
	}
	maxEx, maxVar := maxShareExercises, maxShareVariants
	if f.Kind == ShareLibraryKind {
		maxEx, maxVar = maxLibraryExercises, maxLibraryVariants
	}
	if len(f.Exercises) < 1 || len(f.Exercises) > maxEx {
		return badShare("exercises", "needs 1 to %d exercises", maxEx)
	}
	notes := func(p string, s *string) error {
		if s != nil && len(*s) > 4000 {
			return badShare(p, "is at most 4000 characters")
		}
		return nil
	}
	// groupList checks a list of muscle group names; seen carries names that
	// may not repeat.
	groupList := func(p string, gs []string, seen map[string]bool) error {
		for i, g := range gs {
			gp := fmt.Sprintf("%s[%d]", p, i)
			if !okText(g, 80) {
				return badShare(gp, "must be 1 to 80 characters")
			}
			if seen[lc(g)] {
				return badShare(gp, "repeats a group")
			}
			seen[lc(g)] = true
		}
		return nil
	}

	vars := map[string]*shareVarInfo{}
	refs := map[string]bool{} // variant and superset refs share one namespace
	names := map[string]bool{}
	nVariants := 0
	for ei, e := range f.Exercises {
		ep := fmt.Sprintf("exercises[%d]", ei)
		if !okText(e.Name, 80) {
			return badShare(ep+".name", "must be 1 to 80 characters")
		}
		if k := lc(e.Name); names[k] {
			return badShare(ep+".name", "is in the file twice")
		} else {
			names[k] = true
		}
		if len(e.MuscleGroups) < 1 {
			return badShare(ep+".muscle_groups", "needs at least one muscle group")
		}
		if err := groupList(ep+".muscle_groups", e.MuscleGroups, map[string]bool{}); err != nil {
			return err
		}
		if len(e.Variations) < 1 {
			return badShare(ep+".variations", "needs at least one variation")
		}
		vnames := map[string]bool{}
		for vi, va := range e.Variations {
			vp := fmt.Sprintf("%s.variations[%d]", ep, vi)
			switch {
			case va.Name == nil && len(e.Variations) > 1:
				return badShare(vp+".name", "is required when the exercise has two or more variations")
			case va.Name == nil:
			case !okText(*va.Name, 80):
				return badShare(vp+".name", "must be 1 to 80 characters")
			case vnames[lc(*va.Name)]:
				return badShare(vp+".name", "is in the exercise twice")
			default:
				vnames[lc(*va.Name)] = true
			}
			if va.Tracking != TrackingWeightReps && va.Tracking != TrackingDuration {
				return badShare(vp+".tracking", "must be weight_reps or duration")
			}
			if !validLoad(va.Load) {
				return badShare(vp+".load", "must be weighted, bodyweight or assisted")
			}
			if va.Tracking == TrackingDuration && va.Load == LoadAssisted {
				return badShare(vp+".load", "can't be assisted on a duration exercise")
			}
			if err := notes(vp+".notes", va.Notes); err != nil {
				return err
			}
			if err := groupList(vp+".extra_groups", va.ExtraGroups, map[string]bool{}); err != nil {
				return err
			}
			for ji, v := range va.Variants {
				p := fmt.Sprintf("%s.variants[%d]", vp, ji)
				if nVariants++; nVariants > maxVar {
					return badShare("exercises", "has more than %d variants", maxVar)
				}
				if v.Ref == "" || len(v.Ref) > 40 {
					return badShare(p+".ref", "must be 1 to 40 characters")
				}
				if refs[v.Ref] {
					return badShare(p+".ref", "is used twice")
				}
				refs[v.Ref] = true
				if _, _, err := shareScheme(p, va.Tracking, v, f.IncludesWeights); err != nil {
					return err
				}
				vars[v.Ref] = &shareVarInfo{tracking: va.Tracking, load: va.Load}
			}
		}
	}

	inSuperset := map[string]bool{}
	supersets := map[string]ShareSuperset{}
	for si, s := range f.Supersets {
		p := fmt.Sprintf("supersets[%d]", si)
		if s.Ref == "" || len(s.Ref) > 40 {
			return badShare(p+".ref", "must be 1 to 40 characters")
		}
		if refs[s.Ref] {
			return badShare(p+".ref", "is used twice")
		}
		refs[s.Ref] = true
		if s.Name != nil && len([]rune(*s.Name)) > 80 {
			return badShare(p+".name", "is at most 80 characters")
		}
		if len(s.Members) < 2 {
			return badShare(p+".members", "needs at least two members")
		}
		seen := map[string]bool{}
		for mi, m := range s.Members {
			mp := fmt.Sprintf("%s.members[%d]", p, mi)
			vi, ok := vars[m]
			switch {
			case !ok:
				return badShare(mp, "isn't a variant in the file")
			case seen[m]:
				return badShare(mp, "is in the superset twice")
			case vi.superset != "":
				return badShare(mp, "is already in superset %s", vi.superset)
			}
			seen[m] = true
			vi.superset = s.Ref
			inSuperset[m] = true
		}
		supersets[s.Ref] = s
	}

	if f.Kind != ShareRoutineKind && f.Routine != nil {
		return badShare("routine", "is only for a routine share")
	}
	if f.Kind != ShareWorkoutKind && f.Workout != nil {
		return badShare("workout", "is only for a workout share")
	}
	switch f.Kind {
	case ShareExerciseKind:
		if len(f.Exercises) != 1 {
			return badShare("exercises", "an exercise share holds one exercise")
		}
		if len(f.Supersets) > 0 {
			return badShare("supersets", "an exercise share has no supersets")
		}
	case ShareLibraryKind:
		if len(f.Supersets) > 0 {
			return badShare("supersets", "a library share has no supersets")
		}
	case ShareRoutineKind:
		r := f.Routine
		if r == nil {
			return badShare("routine", "is required")
		}
		if !okText(r.Name, 80) {
			return badShare("routine.name", "must be 1 to 80 characters")
		}
		if err := notes("routine.notes", r.Notes); err != nil {
			return err
		}
		if len(r.Items) < 1 {
			return badShare("routine.items", "needs at least one item")
		}
		for i, it := range r.Items {
			p := fmt.Sprintf("routine.items[%d]", i)
			if _, ok := supersets[it]; ok {
				continue
			}
			if _, ok := vars[it]; !ok {
				return badShare(p, "isn't a variant or superset in the file")
			}
			if inSuperset[it] {
				return badShare(p, "is a superset member; list the superset")
			}
		}
	case ShareWorkoutKind:
		return validateShareWorkout(f, vars, supersets, notes)
	}
	return nil
}

// validateShareWorkout checks the workout in f. vars and supersets are the
// file's variants and supersets by ref, and notes checks a note at a path. It
// returns nil, or 400 invalid_share with a field path.
func validateShareWorkout(f *ShareFile, vars map[string]*shareVarInfo, supersets map[string]ShareSuperset, notes func(string, *string) error) error {
	w := f.Workout
	if w == nil {
		return badShare("workout", "is required")
	}
	if _, err := time.Parse("2006-01-02", w.Date); err != nil {
		return badShare("workout.date", "must be YYYY-MM-DD")
	}
	if w.RoutineName != nil && len([]rune(*w.RoutineName)) > 80 {
		return badShare("workout.routine_name", "is at most 80 characters")
	}
	if err := notes("workout.notes", w.Notes); err != nil {
		return err
	}
	if len(w.Entries) < 1 {
		return badShare("workout.entries", "needs at least one entry")
	}
	for ei, e := range w.Entries {
		p := fmt.Sprintf("workout.entries[%d]", ei)
		if (e.Variant == nil) == (e.Superset == nil) {
			return badShare(p, "needs exactly one of variant and superset")
		}
		if err := notes(p+".notes", e.Notes); err != nil {
			return err
		}
		allowed := map[string]bool{}
		if e.Variant != nil {
			vi, ok := vars[*e.Variant]
			if !ok {
				return badShare(p+".variant", "isn't a variant in the file")
			}
			if vi.superset != "" {
				return badShare(p+".variant", "is a superset member; use the superset")
			}
			allowed[*e.Variant] = true
		} else {
			s, ok := supersets[*e.Superset]
			if !ok {
				return badShare(p+".superset", "isn't a superset in the file")
			}
			for _, m := range s.Members {
				allowed[m] = true
			}
		}
		for si, s := range e.Sets {
			sp := fmt.Sprintf("%s.sets[%d]", p, si)
			if !allowed[s.Variant] {
				return badShare(sp+".variant", "isn't part of the entry")
			}
			if s.Round != nil && *s.Round < 1 {
				return badShare(sp+".round", "must be 1 or more")
			}
			if len(s.Segments) < 1 {
				return badShare(sp+".segments", "needs at least one segment")
			}
			tracking := vars[s.Variant].tracking
			for gi, g := range s.Segments {
				gp := fmt.Sprintf("%s.segments[%d]", sp, gi)
				switch {
				case f.IncludesWeights && g.Weight == nil:
					return badShare(gp+".weight", "is required when the file includes weights")
				case !f.IncludesWeights && g.Weight != nil:
					return badShare(gp+".weight", "must be null when weights are left out")
				case g.Weight != nil:
					if serr := domain.CheckWeight("weight", *g.Weight); serr != nil {
						return badShare(gp+".weight", "%s", serr.Issue)
					}
				}
				if tracking == TrackingDuration && g.Reps != nil {
					return badShare(gp+".reps", "isn't used by a timed exercise")
				}
				if tracking == TrackingWeightReps && g.Seconds != nil {
					return badShare(gp+".seconds", "is only for a timed exercise")
				}
				if g.Reps != nil && (*g.Reps < 1 || *g.Reps > domain.MaxReps) {
					return badShare(gp+".reps", "must be between 1 and 999")
				}
				if g.Seconds != nil && (*g.Seconds < 1 || *g.Seconds > domain.MaxSeconds) {
					return badShare(gp+".seconds", "must be between 1 second and 24 hours")
				}
				if !g.ToFailure && g.Reps == nil && g.Seconds == nil {
					return badShare(gp, "needs a count unless it is to failure")
				}
			}
		}
	}
	return nil
}
