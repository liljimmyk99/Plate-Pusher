package store

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"strings"
)

// MoveInput is what MoveVariation needs: exactly one of IntoID and ExerciseID.
type MoveInput struct {
	IntoID       *int64 // merge into this variation
	ExerciseID   *int64 // move to this exercise as its own variation, called Name
	Name         string
	ExistingName string // names that exercise's variation when it is unnamed
	KeepGroups   bool   // keep the old exercise's muscle groups as extras
}

// MoveVariation moves a variation to another exercise, or merges it into
// another variation (root AGENTS.md §6, use case 19). It returns the exercise
// the variation is now on. An exercise left without variations is deleted. It
// can't be undone. ctx cancels the work, db is the database, userID is the
// signed-in user and id is the variation; in names the destination. It returns
// ErrNotFound when either isn't the user's, and 409 variation_merge_mismatch
// or variation_merge_superset when a merge isn't possible.
func MoveVariation(ctx context.Context, db *sql.DB, userID, id int64, in MoveInput) (Exercise, error) {
	if (in.IntoID == nil) == (in.ExerciseID == nil) {
		return Exercise{}, invalid("into_id", "send exactly one of into_id and exercise_id")
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Exercise{}, err
	}
	defer tx.Rollback()
	// variants (variation_id, exercise_id) references variations (id,
	// exercise_id) and both sides move; check foreign keys at commit.
	if _, err := tx.ExecContext(ctx, `PRAGMA defer_foreign_keys = ON`); err != nil {
		return Exercise{}, err
	}
	v, err := GetVariation(ctx, tx, userID, id)
	if err != nil {
		return Exercise{}, err
	}
	src, err := GetExercise(ctx, tx, userID, v.ExerciseID)
	if err != nil {
		return Exercise{}, err
	}

	destID, exerciseID := id, int64(0)
	if in.IntoID != nil {
		destID = *in.IntoID
		into, err := GetVariation(ctx, tx, userID, destID)
		if err != nil {
			return Exercise{}, err
		}
		exerciseID = into.ExerciseID
		if err := mergeVariationTx(ctx, tx, userID, v, into); err != nil {
			return Exercise{}, err
		}
	} else {
		exerciseID = *in.ExerciseID
		if err := reparentVariationTx(ctx, tx, userID, v, exerciseID, in); err != nil {
			return Exercise{}, err
		}
	}

	// Its own extras always come along; writeExtras drops what the exercise has.
	dest, err := GetVariation(ctx, tx, userID, destID)
	if err != nil {
		return Exercise{}, err
	}
	extras := append(slices.Clone(dest.ExtraGroupIDs), v.ExtraGroupIDs...)
	if in.KeepGroups {
		extras = append(extras, src.GroupIDs...)
	}
	if err := writeExtras(ctx, tx, userID, destID, extras); err != nil {
		return Exercise{}, err
	}

	if _, err := tx.ExecContext(ctx, `UPDATE exercise_aliases SET exercise_id = ?, variation_id = ? WHERE variation_id = ? AND user_id = ?`,
		exerciseID, destID, id, userID); err != nil {
		return Exercise{}, err
	}
	if destID != id {
		if err := forgetCreated(ctx, tx, userID, "variation", id); err != nil {
			return Exercise{}, err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM variations WHERE id = ? AND user_id = ?`, id, userID); err != nil {
			return Exercise{}, err
		}
	}
	oldNames := []string{}
	if v.Name != nil {
		oldNames = displayKeys(src.Name, *v.Name)
	}
	// Every variation always has an exercise, so only a cross-exercise move can empty one.
	if src.ID != exerciseID && len(src.Variations) == 1 {
		oldNames = append(oldNames, src.Name)
		if _, err := tx.ExecContext(ctx, `UPDATE exercise_aliases SET exercise_id = ?, variation_id = ? WHERE exercise_id = ? AND user_id = ?`,
			exerciseID, destID, src.ID, userID); err != nil {
			return Exercise{}, err
		}
		if err := forgetCreated(ctx, tx, userID, "exercise", src.ID); err != nil {
			return Exercise{}, err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM exercises WHERE id = ? AND user_id = ?`, src.ID, userID); err != nil {
			return Exercise{}, err
		}
	}
	for _, n := range oldNames {
		// An alias is a convenience: one that is too long or taken never blocks the move.
		var ve *ValidationError
		var re *RuleError
		if _, err := addAliasTx(ctx, tx, userID, exerciseID, &destID, n); err != nil && !errors.As(err, &ve) && !errors.As(err, &re) {
			return Exercise{}, err
		}
	}
	// Undoing an import must not take what now holds other data.
	for kind, ref := range map[string]int64{"variation": destID, "exercise": exerciseID} {
		if err := forgetCreated(ctx, tx, userID, kind, ref); err != nil {
			return Exercise{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Exercise{}, err
	}
	return GetExercise(ctx, db, userID, exerciseID)
}

// forgetCreated detaches a row from the import that created it. Deleted rows
// need it too: SQLite can give their id to a new row. ctx cancels the work, tx
// is the caller's transaction and userID is the owner. kind and ref name the
// row ("variation", 12). It returns the write's error.
func forgetCreated(ctx context.Context, tx *sql.Tx, userID int64, kind string, ref int64) error {
	_, err := tx.ExecContext(ctx, `DELETE FROM import_created WHERE user_id = ? AND kind = ? AND ref_id = ?`, userID, kind, ref)
	return err
}

// reparentVariationTx puts v last on another exercise. Only exercise ids
// change: its variants and logged sets keep their rows. ctx cancels the work,
// tx is the caller's transaction and userID is the owner. exerciseID is the
// destination, and in holds the name v takes there and one for that exercise's
// unnamed variation. It returns a validation error when it is the same
// exercise, ErrNotFound, or 409 variation_exists.
func reparentVariationTx(ctx context.Context, tx *sql.Tx, userID int64, v Variation, exerciseID int64, in MoveInput) error {
	if exerciseID == v.ExerciseID {
		return invalid("exercise_id", "is the exercise it is already on")
	}
	ex, err := GetExercise(ctx, tx, userID, exerciseID)
	if err != nil {
		return err
	}
	name, err := cleanName("name", in.Name)
	if err != nil {
		return err
	}
	if err := nameExistingTx(ctx, tx, userID, ex, name, in.ExistingName); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx,
		`UPDATE variations SET exercise_id = ?, name = ?,
		        sort_order = (SELECT coalesce(max(sort_order), 0) + 1 FROM variations WHERE exercise_id = ?)
		  WHERE id = ? AND user_id = ?`, exerciseID, name, exerciseID, v.ID, userID)
	if isUniqueViolation(err) {
		return errVariationExists
	}
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE variants SET exercise_id = ? WHERE variation_id = ? AND user_id = ?`, exerciseID, v.ID, userID)
	return err
}

// mergeVariationTx folds from's variants and notes into another variation; the
// caller deletes from. This is the one plan change that writes to logged_sets:
// where both have an isolated variant with the same scheme, from's sets are
// pointed at into's variant. Weights, counts, set numbers and timestamps are
// never written. ctx cancels the work, tx is the caller's transaction and
// userID is the owner. It returns 409 variation_merge_mismatch when they are
// tracked or loaded differently, or 409 variation_merge_superset when a
// superset uses both with the same scheme.
func mergeVariationTx(ctx context.Context, tx *sql.Tx, userID int64, from, into Variation) error {
	if from.ID == into.ID {
		return invalid("into_id", "is the same variation")
	}
	if from.Tracking != into.Tracking || from.Load != into.Load {
		return conflict("variation_merge_mismatch", "These variations are tracked or loaded differently, so their numbers can't be combined.")
	}
	// (scheme, context) pairs both have. Within a superset the two would be the same member twice.
	const pairs = ` FROM variants a JOIN variants b ON b.style = a.style AND b.scheme_key = a.scheme_key AND b.superset_id IS a.superset_id
		WHERE a.variation_id = ? AND b.variation_id = ? AND a.user_id = ?`
	var superset string
	err := tx.QueryRowContext(ctx,
		`SELECT coalesce((SELECT s.name FROM supersets s WHERE s.id = a.superset_id),
		        (SELECT group_concat(n, ' + ') FROM (SELECT `+displayNameSQL("e", "va")+` AS n FROM superset_members m JOIN variants v ON v.id = m.variant_id
		           JOIN exercises e ON e.id = v.exercise_id JOIN variations va ON va.id = v.variation_id
		          WHERE m.superset_id = a.superset_id ORDER BY m.position)), 'one no longer in use')`+
			pairs+` AND a.superset_id IS NOT NULL LIMIT 1`, from.ID, into.ID, userID).Scan(&superset)
	if err == nil {
		return conflict("variation_merge_superset", "A superset uses both variations with the same sets and reps: "+superset+".")
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}

	rows, err := tx.QueryContext(ctx, `SELECT a.id, b.id`+pairs, from.ID, into.ID, userID)
	if err != nil {
		return err
	}
	var same [][2]int64
	for rows.Next() {
		var p [2]int64
		if err := rows.Scan(&p[0], &p[1]); err != nil {
			rows.Close()
			return err
		}
		same = append(same, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, p := range same {
		old, kept := p[0], p[1]
		for _, q := range []string{
			`UPDATE logged_sets SET variant_id = ?1 WHERE variant_id = ?2 AND user_id = ?3`,
			`UPDATE workout_entries SET variant_id = ?1 WHERE variant_id = ?2 AND user_id = ?3`,
			`UPDATE workout_entries SET swapped_from_variant_id = ?1 WHERE swapped_from_variant_id = ?2 AND user_id = ?3`,
			`UPDATE routine_items SET variant_id = ?1 WHERE variant_id = ?2 AND user_id = ?3`,
			`UPDATE variants SET archived = min(archived, (SELECT archived FROM variants WHERE id = ?2)) WHERE id = ?1 AND user_id = ?3`,
		} {
			if _, err := tx.ExecContext(ctx, q, kept, old, userID); err != nil {
				return err
			}
		}
		// Swapped between the two: no longer a swap.
		if _, err := tx.ExecContext(ctx, `UPDATE workout_entries SET swapped_from_variant_id = NULL
			WHERE variant_id = ? AND swapped_from_variant_id = variant_id AND user_id = ?`, kept, userID); err != nil {
			return err
		}
		// Its steps and target history go with it.
		if _, err := tx.ExecContext(ctx, `DELETE FROM variants WHERE id = ? AND user_id = ?`, old, userID); err != nil {
			return err
		}
		for _, id := range p {
			if err := forgetCreated(ctx, tx, userID, "variant", id); err != nil {
				return err
			}
		}
	}

	if _, err := tx.ExecContext(ctx, `UPDATE variants SET variation_id = ?, exercise_id = ? WHERE variation_id = ? AND user_id = ?`,
		into.ID, into.ExerciseID, from.ID, userID); err != nil {
		return err
	}
	notes := into.Notes
	if notes == nil {
		notes = from.Notes
	} else if from.Notes != nil && *from.Notes != *notes {
		joined := *notes + "\n\n" + *from.Notes
		if notes, err = cleanNotes(&joined); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE variations SET notes = ?, archived = ? WHERE id = ? AND user_id = ?`,
		notes, into.Archived && from.Archived, into.ID, userID); err != nil {
		return err
	}
	return nil
}

// nameExistingTx names an exercise's unnamed variation when a second one,
// called name, joins it. Only an only variation can be unnamed. ctx cancels
// the work, tx is the caller's transaction and userID is the owner. ex is the
// exercise and existingName the name to give. It returns nil when there is
// nothing to name, or an error when existingName is missing, invalid or the
// same as name.
func nameExistingTx(ctx context.Context, tx *sql.Tx, userID int64, ex Exercise, name, existingName string) error {
	for _, v := range ex.Variations {
		if v.Name != nil {
			continue
		}
		if strings.TrimSpace(existingName) == "" {
			return errVariationNameRequired
		}
		existing, err := cleanName("existing_variation_name", existingName)
		if err != nil {
			return err
		}
		if strings.EqualFold(existing, name) {
			return errVariationExists
		}
		if _, err := tx.ExecContext(ctx, `UPDATE variations SET name = ? WHERE id = ? AND user_id = ?`, existing, v.ID, userID); err != nil {
			return err
		}
	}
	return nil
}
