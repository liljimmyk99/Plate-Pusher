package store

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Share files (root AGENTS.md use case 21): a portable copy of a routine, an
// exercise or a finished workout, with names instead of ids. These are the
// plain shapes of the spec's ShareFile; the HTTP layer converts them to and
// from the generated types. Weights are hundredths of a pound, durations
// seconds; a nil weight means the sender left weights out.

const (
	ShareFormat  = "plate-pusher-share"
	ShareVersion = 2 // written; version 1 is still read (upgradeShare)

	ShareRoutineKind  = "routine"
	ShareExerciseKind = "exercise"
	ShareWorkoutKind  = "workout"
	ShareLibraryKind  = "library" // every exercise

	maxShareExercises = 200
	maxShareVariants  = 500
	// A library share holds the whole exercise library; the 1 MB cap still applies.
	maxLibraryExercises = 1000
	maxLibraryVariants  = 5000
)

type ShareStep struct {
	Reps         *int64 `json:"reps"`
	ToFailure    bool   `json:"to_failure"`
	TargetWeight *int64 `json:"target_weight"`
}

type ShareVariant struct {
	Ref           string      `json:"ref"`
	Style         string      `json:"style"`
	Sets          int64       `json:"sets"`
	Reps          *int64      `json:"reps"`
	Steps         []ShareStep `json:"steps"`
	ToFailure     bool        `json:"to_failure"`
	TargetWeight  *int64      `json:"target_weight"`
	TargetSeconds *int64      `json:"target_seconds"`
}

// ShareVariation and ShareExercise are version 2. The fields marked v1 are
// only read from version 1 files, which upgradeShare moves into version 2.
type ShareVariation struct {
	Name        *string        `json:"name"` // nil only for an exercise's only variation
	Tracking    string         `json:"tracking"`
	Load        string         `json:"load"`
	Notes       *string        `json:"notes"`
	ExtraGroups []string       `json:"extra_groups"`
	Variants    []ShareVariant `json:"variants"`

	PrimaryGroup    *string  `json:"primary_group,omitempty"`    // v1
	SecondaryGroups []string `json:"secondary_groups,omitempty"` // v1
}

type ShareExercise struct {
	Name         string           `json:"name"`
	MuscleGroups []string         `json:"muscle_groups"`
	Variations   []ShareVariation `json:"variations"`

	Tracking        string   `json:"tracking,omitempty"`         // v1
	Load            string   `json:"load,omitempty"`             // v1
	PrimaryGroup    string   `json:"primary_group,omitempty"`    // v1
	SecondaryGroups []string `json:"secondary_groups,omitempty"` // v1
	Notes           *string  `json:"notes,omitempty"`            // v1
}

type ShareSuperset struct {
	Ref     string   `json:"ref"`
	Name    *string  `json:"name"`
	Members []string `json:"members"`
}

type ShareRoutine struct {
	Name  string   `json:"name"`
	Notes *string  `json:"notes"`
	Items []string `json:"items"`
}

type ShareSegment struct {
	Weight    *int64 `json:"weight"`
	Reps      *int64 `json:"reps"`
	Seconds   *int64 `json:"seconds"`
	ToFailure bool   `json:"to_failure"`
}

type ShareSet struct {
	Variant  string         `json:"variant"`
	Round    *int64         `json:"round"`
	Segments []ShareSegment `json:"segments"`
}

type ShareEntry struct {
	Variant  *string    `json:"variant"`
	Superset *string    `json:"superset"`
	Notes    *string    `json:"notes"`
	Sets     []ShareSet `json:"sets"`
}

type ShareWorkout struct {
	RoutineName *string      `json:"routine_name"`
	Date        string       `json:"date"`
	Notes       *string      `json:"notes"`
	Entries     []ShareEntry `json:"entries"`
}

type ShareFile struct {
	Format          string          `json:"format"`
	Version         int             `json:"version"`
	Kind            string          `json:"kind"`
	SharedAt        string          `json:"shared_at"`
	IncludesWeights bool            `json:"includes_weights"`
	Exercises       []ShareExercise `json:"exercises"`
	Supersets       []ShareSuperset `json:"supersets"`
	Routine         *ShareRoutine   `json:"routine"`
	Workout         *ShareWorkout   `json:"workout"`
}

// ---- Building ----

type shareBuilder struct {
	ctx     context.Context
	q       queryer
	uid     int64
	weights bool
	groups  map[int64]string
	exIdx   map[int64]int // exercise id -> index in file.Exercises
	vnIdx   map[int64]int // variation id -> index within its exercise
	refs    map[int64]string
	ssRefs  map[int64]string
	file    ShareFile
	nVar    int
}

// newShareBuilder returns a builder for a share file of this kind, with the
// owner's muscle group names loaded. ctx cancels the queries, q is the
// database or a transaction, uid is the owner, and weights says whether
// weights go in the file.
func newShareBuilder(ctx context.Context, q queryer, uid int64, kind string, weights bool) (*shareBuilder, error) {
	b := &shareBuilder{ctx: ctx, q: q, uid: uid, weights: weights, groups: map[int64]string{},
		exIdx: map[int64]int{}, vnIdx: map[int64]int{}, refs: map[int64]string{}, ssRefs: map[int64]string{}}
	rows, err := q.QueryContext(ctx, `SELECT id, name FROM muscle_groups WHERE user_id = ?`, uid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var n string
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		b.groups[id] = n
	}
	b.file = ShareFile{Format: ShareFormat, Version: ShareVersion, Kind: kind, SharedAt: time.Now().UTC().Format(time.RFC3339),
		IncludesWeights: weights, Exercises: []ShareExercise{}, Supersets: []ShareSuperset{}}
	return b, rows.Err()
}

// exercise returns e as it appears in the file, without variations yet.
func (b *shareBuilder) exercise(e Exercise) ShareExercise {
	return ShareExercise{Name: e.Name, MuscleGroups: b.names(e.GroupIDs), Variations: []ShareVariation{}}
}

// names returns the names of the muscle groups with these ids.
func (b *shareBuilder) names(ids []int64) []string {
	out := []string{}
	for _, id := range ids {
		out = append(out, b.groups[id])
	}
	return out
}

// w returns the weight v, or nil when weights are left out.
func (b *shareBuilder) w(v *int64) *int64 {
	if !b.weights {
		return nil
	}
	return v
}

// variation makes sure the exercise and variation of the variant v are in the
// file and returns their indexes.
func (b *shareBuilder) variation(v Variant) (int, int, error) {
	ei, ok := b.exIdx[v.ExerciseID]
	if !ok {
		e, err := GetExercise(b.ctx, b.q, b.uid, v.ExerciseID)
		if err != nil {
			return 0, 0, err
		}
		ei = len(b.file.Exercises)
		b.exIdx[e.ID] = ei
		b.file.Exercises = append(b.file.Exercises, b.exercise(e))
	}
	vi, ok := b.vnIdx[v.VariationID]
	if !ok {
		va, err := GetVariation(b.ctx, b.q, b.uid, v.VariationID)
		if err != nil {
			return 0, 0, err
		}
		sv := ShareVariation{Name: va.Name, Tracking: va.Tracking, Load: va.Load, Notes: va.Notes,
			ExtraGroups: b.names(va.ExtraGroupIDs), Variants: []ShareVariant{}}
		ex := &b.file.Exercises[ei]
		vi = len(ex.Variations)
		b.vnIdx[va.ID] = vi
		ex.Variations = append(ex.Variations, sv)
	}
	return ei, vi, nil
}

// variant adds the variant v (once) and returns its ref.
func (b *shareBuilder) variant(v Variant) (string, error) {
	if ref, ok := b.refs[v.ID]; ok {
		return ref, nil
	}
	ei, vi, err := b.variation(v)
	if err != nil {
		return "", err
	}
	b.nVar++
	ref := "v" + strconv.Itoa(b.nVar)
	b.refs[v.ID] = ref
	sv := ShareVariant{Ref: ref, Style: v.Style, Sets: v.Sets, Reps: v.Reps, Steps: []ShareStep{}, ToFailure: v.ToFailure,
		TargetWeight: b.w(v.TargetWeight), TargetSeconds: v.TargetSeconds}
	for _, st := range v.Steps {
		s := ShareStep{ToFailure: st.ToFailure, TargetWeight: b.w(&st.Weight)}
		if !st.ToFailure {
			r := st.Reps
			s.Reps = &r
		}
		sv.Steps = append(sv.Steps, s)
	}
	ex := &b.file.Exercises[ei]
	ex.Variations[vi].Variants = append(ex.Variations[vi].Variants, sv)
	return ref, nil
}

// superset adds the superset s and its members' variants (once) and returns
// its ref.
func (b *shareBuilder) superset(s Superset) (string, error) {
	if ref, ok := b.ssRefs[s.ID]; ok {
		return ref, nil
	}
	ss := ShareSuperset{Name: s.Name, Members: []string{}}
	for _, m := range s.Members {
		ref, err := b.variant(m.Variant)
		if err != nil {
			return "", err
		}
		ss.Members = append(ss.Members, ref)
	}
	ss.Ref = "s" + strconv.Itoa(len(b.file.Supersets)+1)
	b.ssRefs[s.ID] = ss.Ref
	b.file.Supersets = append(b.file.Supersets, ss)
	return ss.Ref, nil
}

// BuildRoutineShare builds the share of a routine: its items and only what
// they use. The routine group is left out. Read-only. ctx cancels the queries,
// q is the database or a transaction, uid is the owner, id is the routine, and
// weights says whether weights go in the file. It returns the file, or
// ErrNotFound when it isn't one of the user's.
func BuildRoutineShare(ctx context.Context, q queryer, uid, id int64, weights bool) (ShareFile, error) {
	r, err := GetRoutine(ctx, q, uid, id)
	if err != nil {
		return ShareFile{}, err
	}
	b, err := newShareBuilder(ctx, q, uid, ShareRoutineKind, weights)
	if err != nil {
		return ShareFile{}, err
	}
	sr := ShareRoutine{Name: r.Name, Notes: r.Notes, Items: []string{}}
	for _, it := range r.Items {
		var ref string
		if it.Variant != nil {
			ref, err = b.variant(*it.Variant)
		} else {
			ref, err = b.superset(*it.Superset)
		}
		if err != nil {
			return ShareFile{}, err
		}
		sr.Items = append(sr.Items, ref)
	}
	b.file.Routine = &sr
	return b.file, nil
}

// BuildExerciseShare builds the share of an exercise: every variation that
// isn't archived with its non-archived isolated variants. Superset variants
// and aliases are left out. ctx cancels the queries, q is the database or a
// transaction, uid is the owner, id is the exercise, and weights says whether
// weights go in the file. It returns the file, or ErrNotFound when it isn't
// one of the user's.
func BuildExerciseShare(ctx context.Context, q queryer, uid, id int64, weights bool) (ShareFile, error) {
	e, err := GetExercise(ctx, q, uid, id)
	if err != nil {
		return ShareFile{}, err
	}
	b, err := newShareBuilder(ctx, q, uid, ShareExerciseKind, weights)
	if err != nil {
		return ShareFile{}, err
	}
	vs, err := loadVariants(ctx, q, uid, `AND v.exercise_id = ? AND v.archived = 0 AND v.superset_id IS NULL`, id)
	if err != nil {
		return ShareFile{}, err
	}
	if err := b.addExercise(e, vs); err != nil {
		return ShareFile{}, err
	}
	return b.file, nil
}

// addExercise adds the exercise e with its non-archived variations and vs, the
// isolated variants of it to include. It returns the first read error.
func (b *shareBuilder) addExercise(e Exercise, vs []Variant) error {
	if _, ok := b.exIdx[e.ID]; !ok {
		b.exIdx[e.ID] = len(b.file.Exercises)
		b.file.Exercises = append(b.file.Exercises, b.exercise(e))
	}
	byVar := map[int64][]Variant{}
	for _, v := range vs {
		byVar[v.VariationID] = append(byVar[v.VariationID], v)
	}
	for _, va := range e.Variations {
		if va.Archived {
			continue
		}
		// An empty variation still travels: seed it through a stand-in variant.
		if len(byVar[va.ID]) == 0 {
			if _, _, err := b.variation(Variant{ExerciseID: e.ID, VariationID: va.ID}); err != nil {
				return err
			}
		}
		for _, v := range byVar[va.ID] {
			if _, err := b.variant(v); err != nil {
				return err
			}
		}
	}
	return nil
}

// BuildLibraryShare builds the share of every exercise that isn't archived,
// each with its non-archived variations and isolated variants. ctx cancels the
// queries, q is the database or a transaction, uid is the owner, and weights
// says whether weights go in the file. It returns the file, or 400
// invalid_share when there are no exercises or too many for one file.
func BuildLibraryShare(ctx context.Context, q queryer, uid int64, weights bool) (ShareFile, error) {
	es, err := loadExercises(ctx, q, uid, `AND e.archived = 0`)
	if err != nil {
		return ShareFile{}, err
	}
	b, err := newShareBuilder(ctx, q, uid, ShareLibraryKind, weights)
	if err != nil {
		return ShareFile{}, err
	}
	vs, err := loadVariants(ctx, q, uid, `AND v.archived = 0 AND v.superset_id IS NULL`)
	if err != nil {
		return ShareFile{}, err
	}
	byEx := map[int64][]Variant{}
	for _, v := range vs {
		byEx[v.ExerciseID] = append(byEx[v.ExerciseID], v)
	}
	for _, e := range es {
		if err := b.addExercise(e, byEx[e.ID]); err != nil {
			return ShareFile{}, err
		}
	}
	// Drop exercises whose variations are all archived: a share exercise needs one.
	kept := b.file.Exercises[:0]
	for _, e := range b.file.Exercises {
		if len(e.Variations) > 0 {
			kept = append(kept, e)
		}
	}
	b.file.Exercises = kept
	switch {
	case len(kept) == 0:
		return ShareFile{}, badShare("exercises", "you have no exercises to export")
	case len(kept) > maxLibraryExercises:
		return ShareFile{}, badShare("exercises", "more than %d exercises can't be exported in one file", maxLibraryExercises)
	case b.nVar > maxLibraryVariants:
		return ShareFile{}, badShare("exercises", "more than %d variants can't be exported in one file", maxLibraryVariants)
	}
	return b.file, nil
}

// BuildWorkoutShare builds the share of a finished workout: the done entries
// with every set and segment. Skipped entries are dropped and a swapped entry
// is shared as the substitute. ctx cancels the queries, q is the database or a
// transaction, uid is the owner, id is the workout, and weights says whether
// weights go in the file. It returns the file, ErrNotFound when it isn't one
// of the user's, or 409 workout_in_progress.
func BuildWorkoutShare(ctx context.Context, q queryer, uid, id int64, weights bool) (ShareFile, error) {
	w, err := GetWorkout(ctx, q, uid, id)
	if err != nil {
		return ShareFile{}, err
	}
	if w.FinishedAt == nil {
		return ShareFile{}, conflict("workout_in_progress", "Finish the workout before sharing it.")
	}
	b, err := newShareBuilder(ctx, q, uid, ShareWorkoutKind, weights)
	if err != nil {
		return ShareFile{}, err
	}
	sw := ShareWorkout{RoutineName: w.RoutineName, Date: w.Date, Notes: w.Notes, Entries: []ShareEntry{}}
	for _, e := range w.Entries {
		if e.Status != EntryDone || (e.Variant == nil && e.Superset == nil) {
			continue
		}
		se := ShareEntry{Notes: e.Notes, Sets: []ShareSet{}}
		members := map[int64]Variant{}
		if e.Variant != nil {
			ref, err := b.variant(*e.Variant)
			if err != nil {
				return ShareFile{}, err
			}
			se.Variant = &ref
			members[e.Variant.ID] = *e.Variant
		} else {
			ref, err := b.superset(*e.Superset)
			if err != nil {
				return ShareFile{}, err
			}
			se.Superset = &ref
			for _, m := range e.Superset.Members {
				members[m.Variant.ID] = m.Variant
			}
		}
		for _, s := range e.Sets {
			v, ok := members[s.VariantID]
			if !ok {
				continue
			}
			ss := ShareSet{Variant: b.refs[v.ID], Round: s.RoundNumber, Segments: []ShareSegment{}}
			for _, g := range s.Segments {
				wt := g.Weight
				ss.Segments = append(ss.Segments, ShareSegment{Weight: b.w(&wt), Reps: g.Reps, Seconds: g.Seconds, ToFailure: g.ToFailure})
			}
			se.Sets = append(se.Sets, ss)
		}
		sw.Entries = append(sw.Entries, se)
	}
	b.file.Workout = &sw
	return b.file, nil
}

// ---- Validation ----

// badShare returns 400 invalid_share for the field at this path in the file;
// format and a make the issue, as in fmt.Sprintf.
func badShare(field, format string, a ...any) error {
	return &RuleError{Status: 400, Code: "invalid_share", Message: "This share file isn't valid.", Field: field, Issue: fmt.Sprintf(format, a...)}
}

// okText reports whether s, trimmed, is 1 to max characters long.
func okText(s string, max int) bool {
	n := len([]rune(strings.TrimSpace(s)))
	return n >= 1 && n <= max
}
