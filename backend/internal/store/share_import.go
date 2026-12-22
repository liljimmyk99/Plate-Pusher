package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

const sharedSuffix = " (shared)"

// ShareGroupAnswer answers a muscle group of the file that the caller has no
// group of that name for: pick one of their groups, or create it.
type ShareGroupAnswer struct {
	Name          string
	MuscleGroupID *int64
	Create        bool
}

// ShareVariationMap maps a file variation onto a variation of the matched
// exercise (by id) instead of the one with the same name.
type ShareVariationMap struct {
	Exercise    string
	Variation   *string // nil for an unnamed only variation
	VariationID int64
}

// ShareVariationRef names a file variation to leave out of an import.
type ShareVariationRef struct {
	Exercise  string
	Variation *string // nil for an unnamed only variation
}

// ShareTargetAnswer is the target load for a new variant.
type ShareTargetAnswer struct {
	Ref         string
	Weight      *int64
	Seconds     *int64
	StepWeights []int64
}

// ShareImportInput is a share file with the caller's answers.
type ShareImportInput struct {
	Share          ShareFile
	Resolutions    []ImportResolution
	VariationMap   []ShareVariationMap
	SkipVariations []ShareVariationRef // exercise and library shares only
	Groups         []ShareGroupAnswer
	Targets        []ShareTargetAnswer
	RoutineName    string
	RoutineGroupID *int64
	SaveAsRoutine  bool
}

// ShareImportResult is what an import made.
type ShareImportResult struct {
	ImportID   int64
	RoutineID  *int64
	ExerciseID *int64
}

// GroupRef is a muscle group of the caller's.
type GroupRef struct {
	ID         int64
	Name       string
	Deprecated bool
}

// ShareGroupMatch is a muscle group of the file and the caller's group of
// that name, if any.
type ShareGroupMatch struct {
	Name  string
	Match *GroupRef
}

// ShareVariantReview is how one variant of the file lands in the library.
type ShareVariantReview struct {
	Ref, Exercise, Label string
	Variation            *string
	Existing             bool
	OwnTarget            *string
}

// SharePreview is the review of a share file. Nothing is stored.
type SharePreview struct {
	Kind             string
	Name             string
	IncludesWeights  bool
	Exercises        int
	Variants         int
	Supersets        int
	Items            int
	Names            []ImportName
	Groups           []ShareGroupMatch
	VariantReviews   []ShareVariantReview
	RoutineName      string
	RoutineNameTaken bool
}

// lc returns s trimmed and in lowercase, for comparing names.
func lc(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

// shareVariantCount returns how many variants the file f holds.
func shareVariantCount(f *ShareFile) int {
	n := 0
	for _, e := range f.Exercises {
		for _, va := range e.Variations {
			n += len(va.Variants)
		}
	}
	return n
}

// shareTitle returns the name of what the file f holds: the routine, exercise
// or workout.
func shareTitle(f *ShareFile) string {
	switch {
	case f.Routine != nil:
		return strings.TrimSpace(f.Routine.Name)
	case f.Workout != nil:
		if f.Workout.RoutineName != nil && strings.TrimSpace(*f.Workout.RoutineName) != "" {
			return strings.TrimSpace(*f.Workout.RoutineName)
		}
		return "Workout"
	}
	if f.Kind == ShareLibraryKind {
		return "All exercises"
	}
	return strings.TrimSpace(f.Exercises[0].Name)
}

// shareFileName returns the name the import of f is listed under, "Shared
// routine · Legs A", capped at 120 characters.
func shareFileName(f *ShareFile) string {
	n := "Shared " + f.Kind + " · " + shareTitle(f)
	if r := []rune(n); len(r) > 120 {
		n = string(r[:120])
	}
	return n
}

// shareGroupNames returns the distinct muscle group names in the file f, in
// file order.
func shareGroupNames(f *ShareFile) []string {
	seen := map[string]bool{}
	var out []string
	add := func(n string) {
		if k := lc(n); !seen[k] {
			seen[k] = true
			out = append(out, strings.TrimSpace(n))
		}
	}
	for _, e := range f.Exercises {
		for _, g := range e.MuscleGroups {
			add(g)
		}
		for _, va := range e.Variations {
			for _, g := range va.ExtraGroups {
				add(g)
			}
		}
	}
	return out
}

// loadGroupsByName returns the caller's muscle groups by lowercase name. ctx
// cancels the query, q is the database or a transaction, and uid is the
// caller.
func loadGroupsByName(ctx context.Context, q queryer, uid int64) (map[string]*GroupRef, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, name, deprecated FROM muscle_groups WHERE user_id = ?`, uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]*GroupRef{}
	for rows.Next() {
		g := &GroupRef{}
		if err := rows.Scan(&g.ID, &g.Name, &g.Deprecated); err != nil {
			return nil, err
		}
		out[lc(g.Name)] = g
	}
	return out, rows.Err()
}

// matchShareNames matches each exercise of the file f like an import does, and
// warns where a variation differs from the one it lands on. ctx cancels the
// queries, q is the database or a transaction, and uid is the caller. It
// returns one match per exercise, in file order.
func matchShareNames(ctx context.Context, q queryer, uid int64, f *ShareFile) ([]ImportName, error) {
	names := make([]string, len(f.Exercises))
	for i, e := range f.Exercises {
		names[i] = e.Name
	}
	matches, err := MatchNames(ctx, q, uid, names)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for _, m := range matches {
		if m.Exercise != nil {
			ids = append(ids, m.Exercise.ID)
		}
		for _, s := range m.Similar {
			ids = append(ids, s.ID)
		}
	}
	infos, err := exerciseInfos(ctx, q, uid, ids)
	if err != nil {
		return nil, err
	}
	out := make([]ImportName, len(f.Exercises))
	for i, e := range f.Exercises {
		m := matches[i]
		first := e.Variations[0]
		n := ImportName{Name: e.Name, Kind: m.Kind, Tracking: first.Tracking, Load: first.Load, Warnings: []string{}, Similar: []ImportExercise{}}
		for _, va := range e.Variations {
			n.Rows += len(va.Variants)
		}
		if m.Exercise != nil {
			x := infos[m.Exercise.ID].pick(*m.Exercise)
			n.Exercise = &x
		}
		for _, s := range m.Similar {
			n.Similar = append(n.Similar, infos[s.ID].pick(s))
		}
		target := n.Exercise
		if target == nil && len(n.Similar) > 0 {
			target = &n.Similar[0]
		}
		// Each file variation against the variation it lands on.
		for _, va := range e.Variations {
			if target == nil {
				break
			}
			v, ok := shareVariationFor(target, va)
			if !ok {
				continue
			}
			if v.Tracking != va.Tracking && !slices.Contains(n.Warnings, WarnTracking) {
				n.Warnings = append(n.Warnings, WarnTracking)
			}
			if va.Load == LoadAssisted && v.Load != LoadAssisted && !slices.Contains(n.Warnings, WarnAssist) {
				n.Warnings = append(n.Warnings, WarnAssist)
			}
			if va.Load == LoadBodyweight && v.Load != LoadBodyweight && !slices.Contains(n.Warnings, WarnBodyweight) {
				n.Warnings = append(n.Warnings, WarnBodyweight)
			}
		}
		out[i] = n
	}
	return out, nil
}

// shareVariationFor returns the variation of ex, the caller's exercise, that
// the file variation va lands on without a variation_map answer: the one of
// the same name (ignoring case), or for an unnamed file variation the one the
// name picked, else the first. It returns false when there is none.
func shareVariationFor(ex *ImportExercise, va ShareVariation) (Variation, bool) {
	if va.Name == nil {
		return ex.target(), true
	}
	for _, v := range ex.Variations {
		if v.Name != nil && lc(*v.Name) == lc(*va.Name) {
			return v, true
		}
	}
	return Variation{}, false
}

// fmtLb returns w, in hundredths of a pound, as pounds without trailing zeros:
// 250 is "2.5".
func fmtLb(w int64) string {
	s := strconv.FormatInt(w/100, 10)
	if r := w % 100; r != 0 {
		s += "." + strings.TrimRight(fmt.Sprintf("%02d", r), "0")
	}
	return s
}

// loadLabel returns the weight w as shown for this load type: "@ 135", "BW +
// 25", "Assist 5".
func loadLabel(load string, w int64) string {
	switch load {
	case LoadBodyweight:
		if w == 0 {
			return "BW"
		}
		return "BW + " + fmtLb(w)
	case LoadAssisted:
		if w == 0 {
			return "Unassisted"
		}
		return "Assist " + fmtLb(w)
	}
	return "@ " + fmtLb(w)
}

// targetLabel returns the target load of v as a short label, or "" when it has
// none.
func targetLabel(v Variant) string {
	switch {
	case v.Style == domain.StyleDrop:
		parts := make([]string, len(v.Steps))
		for i, st := range v.Steps {
			parts[i] = fmtLb(st.Weight)
		}
		return "@ " + strings.Join(parts, " → ")
	case v.Tracking == TrackingDuration:
		if v.TargetSeconds == nil {
			return ""
		}
		return strconv.FormatInt(*v.TargetSeconds, 10) + "s"
	case v.TargetWeight != nil:
		return loadLabel(v.Load, *v.TargetWeight)
	}
	return ""
}

// schemeLabel returns the scheme of v, whose variation has this tracking and
// whose scheme key is key, as the import grammar writes it: 3x10, 3xF, 3x60s,
// 10>8>6.
func schemeLabel(tracking string, v ShareVariant, key string) string {
	switch {
	case v.Style == domain.StyleDrop && v.Sets == 1:
		return strings.TrimPrefix(key, "1x")
	case v.Style == domain.StyleStraight && tracking == TrackingDuration && !v.ToFailure && v.TargetSeconds != nil:
		return fmt.Sprintf("%dx%ds", v.Sets, *v.TargetSeconds)
	}
	return key
}

// shareRoutineName returns the prefilled routine name for the file f: the
// file's, with " (shared)" added when the caller has a routine by that name
// (taken). It is empty for exercise and library shares. ctx cancels the query,
// q is the database or a transaction, and uid is the caller.
func shareRoutineName(ctx context.Context, q queryer, uid int64, f *ShareFile) (name string, taken bool, err error) {
	if f.Kind == ShareExerciseKind || f.Kind == ShareLibraryKind {
		return "", false, nil
	}
	name = shareTitle(f)
	taken, err = exists(ctx, q, `SELECT 1 FROM routines WHERE user_id = ? AND lower(name) = lower(?)`, uid, name)
	if err == nil && taken {
		name += sharedSuffix
	}
	return name, taken, err
}

// PreviewShare reviews the share file f against the caller's library. It is
// read-only and stores nothing. Which variants exist already is judged on the
// names that match exactly or by alias; a similar name counts as new until the
// caller answers it at import. ctx cancels the queries, q is the database or a
// transaction, and uid is the caller. It returns the review, or 400
// invalid_share.
func PreviewShare(ctx context.Context, q queryer, uid int64, f *ShareFile) (SharePreview, error) {
	if err := ValidateShare(f); err != nil {
		return SharePreview{}, err
	}
	p := SharePreview{Kind: f.Kind, Name: shareTitle(f), IncludesWeights: f.IncludesWeights, Exercises: len(f.Exercises),
		Variants: shareVariantCount(f), Supersets: len(f.Supersets), Groups: []ShareGroupMatch{}, VariantReviews: []ShareVariantReview{}}
	switch {
	case f.Routine != nil:
		p.Items = len(f.Routine.Items)
	case f.Workout != nil:
		p.Items = len(f.Workout.Entries)
	}
	var err error
	if p.Names, err = matchShareNames(ctx, q, uid, f); err != nil {
		return p, err
	}
	have, err := loadGroupsByName(ctx, q, uid)
	if err != nil {
		return p, err
	}
	for _, n := range shareGroupNames(f) {
		p.Groups = append(p.Groups, ShareGroupMatch{Name: n, Match: have[lc(n)]})
	}
	if p.RoutineName, p.RoutineNameTaken, err = shareRoutineName(ctx, q, uid, f); err != nil {
		return p, err
	}

	inSuperset := map[string]string{}
	complete := map[string]bool{} // every member's variation exists
	for _, s := range f.Supersets {
		complete[s.Ref] = true
		for _, m := range s.Members {
			inSuperset[m] = s.Ref
		}
	}
	sigs := map[string][]string{}
	reviews := map[string]*ShareVariantReview{}
	for i, e := range f.Exercises {
		for _, va := range e.Variations {
			var vid int64
			if ex := p.Names[i].Exercise; ex != nil {
				if v, ok := shareVariationFor(ex, va); ok && v.Tracking == va.Tracking {
					vid = v.ID
				}
			}
			for _, v := range va.Variants {
				_, key, err := shareScheme("variant "+v.Ref, va.Tracking, v, f.IncludesWeights)
				if err != nil {
					return p, err
				}
				r := &ShareVariantReview{Ref: v.Ref, Exercise: e.Name, Variation: va.Name, Label: schemeLabel(va.Tracking, v, key)}
				reviews[v.Ref] = r
				if sref, ok := inSuperset[v.Ref]; ok {
					complete[sref] = complete[sref] && vid != 0
					sigs[sref] = append(sigs[sref], fmt.Sprintf("%d:%s:%s", vid, v.Style, key))
					continue
				}
				if vid == 0 {
					continue
				}
				var id int64
				err = q.QueryRowContext(ctx, `SELECT id FROM variants WHERE variation_id = ? AND style = ? AND scheme_key = ? AND superset_id IS NULL`,
					vid, v.Style, key).Scan(&id)
				if errors.Is(err, sql.ErrNoRows) {
					continue
				}
				if err != nil {
					return p, err
				}
				cur, err := GetVariant(ctx, q, uid, id)
				if err != nil {
					return p, err
				}
				r.Existing = true
				if l := targetLabel(cur); l != "" {
					r.OwnTarget = &l
				}
			}
		}
	}
	for _, s := range f.Supersets {
		if !complete[s.Ref] {
			continue
		}
		if _, err := findSupersetID(ctx, q, uid, strings.Join(sigs[s.Ref], "|")); errors.Is(err, sql.ErrNoRows) {
			continue
		} else if err != nil {
			return p, err
		}
		for _, m := range s.Members {
			reviews[m].Existing = true
		}
	}
	for _, e := range f.Exercises {
		for _, va := range e.Variations {
			for _, v := range va.Variants {
				p.VariantReviews = append(p.VariantReviews, *reviews[v.Ref])
			}
		}
	}
	return p, nil
}
