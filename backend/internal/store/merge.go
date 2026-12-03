package store

import (
	"context"
	"database/sql"
	"slices"
	"strings"
)

// MergeInput is what MergeExercises needs (root AGENTS.md §6, use case 19).
type MergeInput struct {
	Name              string
	PrimaryGroupID    int64
	SecondaryGroupIDs []int64
	Notes             *string
	SourceIDs         []int64          // 2–3 distinct exercises
	Variations        []MergeVariation // every variation of every source, in the new order
}

// MergeVariation names one source variation on the merged exercise.
type MergeVariation struct {
	VariationID int64
	Name        string
}

var errMergeSources = badRequest("merge_sources",
	"Choose two or three different exercises and name every one of their variations once.")

// MergeExercises creates a new exercise and moves every variation of the
// sources onto it, keeping variation and variant ids, so routines, supersets,
// targets, workouts and logged sets keep pointing at the same rows (no logged
// set is written). Source names and aliases become aliases of the new
// exercise, and the sources are deleted. It can't be undone.
func MergeExercises(ctx context.Context, db *sql.DB, userID int64, in MergeInput) (Exercise, error) {
	if len(in.SourceIDs) < 2 || len(in.SourceIDs) > 3 {
		return Exercise{}, errMergeSources
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Exercise{}, err
	}
	defer tx.Rollback()

	sources := make([]Exercise, 0, len(in.SourceIDs))
	sourceOf := map[int64]int{} // variation id -> index in sources
	keep := map[int64]bool{}    // groups already in use on a source may stay even if deprecated
	for i, id := range in.SourceIDs {
		if slices.Contains(in.SourceIDs[:i], id) {
			return Exercise{}, errMergeSources
		}
		e, err := GetExercise(ctx, tx, userID, id)
		if err != nil {
			return Exercise{}, err
		}
		for _, v := range e.Variations {
			sourceOf[v.ID] = len(sources)
		}
		keep[e.PrimaryGroupID] = true
		for _, g := range e.SecondaryGroupIDs {
			keep[g] = true
		}
		sources = append(sources, e)
	}
	for _, e := range sources[1:] {
		if e.Tracking != sources[0].Tracking {
			return Exercise{}, conflict("merge_tracking_mismatch", "Only exercises with the same tracking type can be merged.")
		}
		if e.Load != sources[0].Load {
			return Exercise{}, conflict("merge_load_mismatch", "Only exercises with the same load type can be merged.")
		}
	}

	if len(in.Variations) != len(sourceOf) {
		return Exercise{}, errMergeSources
	}
	names := make([]string, len(in.Variations))
	seenVar := map[int64]bool{}
	seenName := map[string]bool{}
	for i, mv := range in.Variations {
		if _, ok := sourceOf[mv.VariationID]; !ok || seenVar[mv.VariationID] {
			return Exercise{}, errMergeSources
		}
		seenVar[mv.VariationID] = true
		n, err := cleanName("variations", mv.Name)
		if err != nil {
			return Exercise{}, err
		}
		if k := strings.ToLower(n); seenName[k] {
			return Exercise{}, errVariationExists
		} else {
			seenName[k] = true
		}
		names[i] = n
	}

	name, err := cleanName("name", in.Name)
	if err != nil {
		return Exercise{}, err
	}
	notes, err := cleanNotes(in.Notes)
	if err != nil {
		return Exercise{}, err
	}
	if err := checkGroups(ctx, tx, userID, in.PrimaryGroupID, in.SecondaryGroupIDs, keep); err != nil {
		return Exercise{}, err
	}

	// variants (variation_id, exercise_id) references variations (id,
	// exercise_id) and both sides move; check foreign keys at commit.
	if _, err := tx.ExecContext(ctx, `PRAGMA defer_foreign_keys = ON`); err != nil {
		return Exercise{}, err
	}
	// Free the source names first: the new name may be one of them.
	for _, e := range sources {
		if _, err := tx.ExecContext(ctx, `UPDATE exercises SET name = 'merging ' || id WHERE id = ? AND user_id = ?`, e.ID, userID); err != nil {
			return Exercise{}, err
		}
	}
	res, err := tx.ExecContext(ctx,
		`INSERT INTO exercises (user_id, name, tracking, load, notes) VALUES (?, ?, ?, ?, ?)`,
		userID, name, sources[0].Tracking, sources[0].Load, notes)
	if isUniqueViolation(err) {
		return Exercise{}, errExerciseExists
	}
	if err != nil {
		return Exercise{}, err
	}
	newID, _ := res.LastInsertId()
	if err := writeGroups(ctx, tx, userID, newID, in.PrimaryGroupID, in.SecondaryGroupIDs); err != nil {
		return Exercise{}, err
	}

	newGroups := GroupChoice{Primary: in.PrimaryGroupID, Secondary: in.SecondaryGroupIDs}
	for i, mv := range in.Variations {
		src := sources[sourceOf[mv.VariationID]]
		var v Variation
		for _, sv := range src.Variations {
			if sv.ID == mv.VariationID {
				v = sv
			}
		}
		vnotes := joinNotes(src.Notes, v.Notes)
		if _, err := tx.ExecContext(ctx,
			`UPDATE variations SET exercise_id = ?, name = ?, sort_order = ?, notes = ? WHERE id = ? AND user_id = ?`,
			newID, names[i], i+1, vnotes, v.ID, userID); err != nil {
			return Exercise{}, err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE variants SET exercise_id = ? WHERE variation_id = ? AND user_id = ?`,
			newID, v.ID, userID); err != nil {
			return Exercise{}, err
		}
		srcGroups := GroupChoice{Primary: src.PrimaryGroupID, Secondary: src.SecondaryGroupIDs}
		if v.Groups == nil && !sameGroups(srcGroups, newGroups) {
			if err := writeGroupRows(ctx, tx, "variation_muscle_groups", "variation_id", userID, v.ID,
				srcGroups.Primary, srcGroups.Secondary); err != nil {
				return Exercise{}, err
			}
		}
	}

	ids := make([]any, 0, len(sources)+2)
	ids = append(ids, newID, userID)
	for _, e := range sources {
		ids = append(ids, e.ID)
	}
	in3 := placeholders(len(sources))
	if _, err := tx.ExecContext(ctx,
		`UPDATE exercise_aliases SET exercise_id = ? WHERE user_id = ? AND exercise_id IN (`+in3+`)`, ids...); err != nil {
		return Exercise{}, err
	}
	if _, err := tx.ExecContext(ctx,
		`DELETE FROM exercises WHERE user_id = ? AND id IN (`+in3+`)`, ids[1:]...); err != nil {
		return Exercise{}, err
	}
	for _, e := range sources {
		if _, err := addAliasTx(ctx, tx, userID, newID, e.Name); err != nil {
			return Exercise{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Exercise{}, err
	}
	return GetExercise(ctx, db, userID, newID)
}

// joinNotes puts a source exercise's how-to notes before a variation's own.
func joinNotes(exercise, variation *string) *string {
	switch {
	case exercise == nil:
		return variation
	case variation == nil:
		return exercise
	}
	s := *exercise + "\n" + *variation
	return &s
}

func sameGroups(a, b GroupChoice) bool {
	if a.Primary != b.Primary || len(a.Secondary) != len(b.Secondary) {
		return false
	}
	for _, g := range a.Secondary {
		if !slices.Contains(b.Secondary, g) {
			return false
		}
	}
	return true
}
