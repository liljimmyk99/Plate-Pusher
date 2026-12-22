package store

import (
	"context"
	"database/sql"
	"errors"
)

// Mid-workout deviations (root AGENTS.md §6, use case 7): skip, swap, add,
// reorder. None of them ever touches the routine.

// EntryTarget picks what an added or swapped entry does: an isolated
// variant, a superset (add only), or a scheme got or created as an isolated
// variant.
type EntryTarget struct {
	VariantID  *int64
	SupersetID *int64
	Spec       *VariantSpec
}

var errWorkoutFinished = conflict("workout_finished", "This workout is finished. Only its sets and notes can be edited.")

// inProgressTx begins a transaction on a workout that must be in progress. ctx
// cancels the work, db is the database, and userID and workoutID name the
// workout. It returns the open transaction, which the caller must end,
// ErrNotFound, or errWorkoutFinished.
func inProgressTx(ctx context.Context, db *sql.DB, userID, workoutID int64) (*sql.Tx, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	finished, err := workoutState(ctx, tx, userID, workoutID)
	if err == nil && finished {
		err = errWorkoutFinished
	}
	if err != nil {
		tx.Rollback()
		return nil, err
	}
	return tx, nil
}

// isolatedVariant returns the id of the user's isolated variant that t names
// by id or spec, creating it from the spec if needed. ctx cancels the work, tx
// is the caller's transaction and userID is the owner. A variant id that isn't
// theirs, or belongs to a superset, is a validation error.
func isolatedVariant(ctx context.Context, tx *sql.Tx, userID int64, t EntryTarget) (int64, error) {
	if t.Spec != nil {
		id, _, err := getOrCreateVariant(ctx, tx, userID, *t.Spec, nil)
		return id, err
	}
	ok, err := exists(ctx, tx, `SELECT 1 FROM variants WHERE id = ? AND user_id = ? AND superset_id IS NULL`, *t.VariantID, userID)
	if err != nil {
		return 0, err
	}
	if !ok {
		return 0, invalid("variant_id", "is not one of your isolated variants")
	}
	return *t.VariantID, nil
}

// entryHasSets reports whether the entry entryID has any logged set. ctx
// cancels the query and q is the database or a transaction.
func entryHasSets(ctx context.Context, q queryer, entryID int64) (bool, error) {
	return exists(ctx, q, `SELECT 1 FROM logged_sets WHERE entry_id = ?`, entryID)
}

// AddEntry adds an ad-hoc entry at the end of a workout in progress. ctx
// cancels the work, db is the database, and userID and workoutID name the
// workout. t names exactly one variant, superset or new scheme. It returns the
// updated workout.
func AddEntry(ctx context.Context, db *sql.DB, userID, workoutID int64, t EntryTarget) (Workout, error) {
	n := 0
	for _, set := range []bool{t.VariantID != nil, t.SupersetID != nil, t.Spec != nil} {
		if set {
			n++
		}
	}
	if n != 1 {
		return Workout{}, invalid("variant_id", "send exactly one of variant_id, superset_id or scheme")
	}
	tx, err := inProgressTx(ctx, db, userID, workoutID)
	if err != nil {
		return Workout{}, err
	}
	defer tx.Rollback()
	var vid, sid any
	if t.SupersetID != nil {
		ok, err := exists(ctx, tx, `SELECT 1 FROM supersets WHERE id = ? AND user_id = ?`, *t.SupersetID, userID)
		if err != nil {
			return Workout{}, err
		}
		if !ok {
			return Workout{}, invalid("superset_id", "is not one of your supersets")
		}
		sid = *t.SupersetID
	} else {
		id, err := isolatedVariant(ctx, tx, userID, t)
		if err != nil {
			return Workout{}, err
		}
		vid = id
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO workout_entries (workout_id, user_id, position, variant_id, superset_id, ad_hoc)
		 VALUES (?, ?, (SELECT coalesce(max(position), 0) + 1 FROM workout_entries WHERE workout_id = ?), ?, ?, 1)`,
		workoutID, userID, workoutID, vid, sid); err != nil {
		return Workout{}, err
	}
	if err := tx.Commit(); err != nil {
		return Workout{}, err
	}
	return GetWorkout(ctx, db, userID, workoutID)
}

// ReorderEntries puts the entries of a workout in progress in the order of
// ids, which must list every entry once. ctx cancels the work, db is the
// database, and userID and workoutID name the workout. It returns the updated
// workout.
func ReorderEntries(ctx context.Context, db *sql.DB, userID, workoutID int64, ids []int64) (Workout, error) {
	tx, err := inProgressTx(ctx, db, userID, workoutID)
	if err != nil {
		return Workout{}, err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `SELECT id FROM workout_entries WHERE workout_id = ? AND user_id = ?`, workoutID, userID)
	if err != nil {
		return Workout{}, err
	}
	have := map[int64]bool{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return Workout{}, err
		}
		have[id] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return Workout{}, err
	}
	seen := map[int64]bool{}
	for _, id := range ids {
		if !have[id] || seen[id] {
			return Workout{}, invalid("ids", "must list every entry exactly once")
		}
		seen[id] = true
	}
	if len(seen) != len(have) {
		return Workout{}, invalid("ids", "must list every entry exactly once")
	}
	if err := setPositions(ctx, tx, workoutID, ids); err != nil {
		return Workout{}, err
	}
	if err := tx.Commit(); err != nil {
		return Workout{}, err
	}
	return GetWorkout(ctx, db, userID, workoutID)
}

// setEntryStatus sets an entry of a workout in progress to status
// (EntrySkipped or EntryPending). ctx cancels the work, db is the database,
// and userID, workoutID and entryID name the entry. It returns the updated
// entry, or 409 entry_has_sets when skipping one with logged sets.
func setEntryStatus(ctx context.Context, db *sql.DB, userID, workoutID, entryID int64, status string) (Entry, error) {
	tx, err := inProgressTx(ctx, db, userID, workoutID)
	if err != nil {
		return Entry{}, err
	}
	defer tx.Rollback()
	if _, err := getEntryRef(ctx, tx, userID, workoutID, entryID); err != nil {
		return Entry{}, err
	}
	if status == EntrySkipped {
		if has, err := entryHasSets(ctx, tx, entryID); err != nil {
			return Entry{}, err
		} else if has {
			return Entry{}, conflict("entry_has_sets", "This entry has logged sets. Delete them first.")
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE workout_entries SET status = ? WHERE id = ?`, status, entryID); err != nil {
		return Entry{}, err
	}
	if err := tx.Commit(); err != nil {
		return Entry{}, err
	}
	return GetEntry(ctx, db, userID, workoutID, entryID)
}

// SkipEntry marks an entry without sets skipped. ctx cancels the work, db is
// the database, and userID, workoutID and entryID name the entry. It returns
// the updated entry, or 409 entry_has_sets.
func SkipEntry(ctx context.Context, db *sql.DB, userID, workoutID, entryID int64) (Entry, error) {
	return setEntryStatus(ctx, db, userID, workoutID, entryID, EntrySkipped)
}

// UnskipEntry puts a skipped entry back to pending. ctx cancels the work, db
// is the database, and userID, workoutID and entryID name the entry. It
// returns the updated entry.
func UnskipEntry(ctx context.Context, db *sql.DB, userID, workoutID, entryID int64) (Entry, error) {
	return setEntryStatus(ctx, db, userID, workoutID, entryID, EntryPending)
}

// SwapEntry points an isolated entry without sets at another isolated variant,
// keeping the planned one as swapped_from. Swapping back to the planned one
// clears it. ctx cancels the work, db is the database, and userID, workoutID
// and entryID name the entry. t names the substitute by variant id or new
// scheme. It returns the updated entry, or 409 entry_has_sets.
func SwapEntry(ctx context.Context, db *sql.DB, userID, workoutID, entryID int64, t EntryTarget) (Entry, error) {
	if (t.VariantID == nil) == (t.Spec == nil) || t.SupersetID != nil {
		return Entry{}, invalid("variant_id", "send exactly one of variant_id or scheme")
	}
	tx, err := inProgressTx(ctx, db, userID, workoutID)
	if err != nil {
		return Entry{}, err
	}
	defer tx.Rollback()
	ref, err := getEntryRef(ctx, tx, userID, workoutID, entryID)
	if err != nil {
		return Entry{}, err
	}
	if ref.variantID == nil {
		return Entry{}, invalid("entry_id", "a superset can't be swapped; skip it and add another")
	}
	if has, err := entryHasSets(ctx, tx, entryID); err != nil {
		return Entry{}, err
	} else if has {
		return Entry{}, conflict("entry_has_sets", "This entry has logged sets. Delete them first, or add another exercise.")
	}
	newID, err := isolatedVariant(ctx, tx, userID, t)
	if err != nil {
		return Entry{}, err
	}
	var swapped sql.NullInt64
	if err := tx.QueryRowContext(ctx, `SELECT swapped_from_variant_id FROM workout_entries WHERE id = ?`, entryID).Scan(&swapped); err != nil {
		return Entry{}, err
	}
	planned := *ref.variantID
	if swapped.Valid {
		planned = swapped.Int64
	}
	var from any = planned
	if newID == planned {
		from = nil
	}
	if _, err := tx.ExecContext(ctx, `UPDATE workout_entries SET variant_id = ?, swapped_from_variant_id = ?, target_decision = NULL WHERE id = ?`,
		newID, from, entryID); err != nil {
		return Entry{}, err
	}
	if err := tx.Commit(); err != nil {
		return Entry{}, err
	}
	return GetEntry(ctx, db, userID, workoutID, entryID)
}

// DeleteEntry removes an ad-hoc entry without sets from a workout in progress.
// ctx cancels the work, db is the database, and userID, workoutID and entryID
// name the entry. It returns the updated workout, 409 entry_planned for an
// entry from the routine, or 409 entry_has_sets.
func DeleteEntry(ctx context.Context, db *sql.DB, userID, workoutID, entryID int64) (Workout, error) {
	tx, err := inProgressTx(ctx, db, userID, workoutID)
	if err != nil {
		return Workout{}, err
	}
	defer tx.Rollback()
	var adHoc bool
	err = tx.QueryRowContext(ctx, `SELECT ad_hoc FROM workout_entries WHERE id = ? AND workout_id = ? AND user_id = ?`, entryID, workoutID, userID).Scan(&adHoc)
	if errors.Is(err, sql.ErrNoRows) {
		return Workout{}, ErrNotFound
	}
	if err != nil {
		return Workout{}, err
	}
	if !adHoc {
		return Workout{}, conflict("entry_planned", "This entry is from the routine. Skip it instead.")
	}
	if has, err := entryHasSets(ctx, tx, entryID); err != nil {
		return Workout{}, err
	} else if has {
		return Workout{}, conflict("entry_has_sets", "This entry has logged sets. Delete them first.")
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM workout_entries WHERE id = ?`, entryID); err != nil {
		return Workout{}, err
	}
	// Close the gap.
	ids, err := entryIDs(ctx, tx, workoutID)
	if err != nil {
		return Workout{}, err
	}
	if err := setPositions(ctx, tx, workoutID, ids); err != nil {
		return Workout{}, err
	}
	if err := tx.Commit(); err != nil {
		return Workout{}, err
	}
	return GetWorkout(ctx, db, userID, workoutID)
}

// UpdateEntryNotes sets an entry's note, or clears it when notes is nil or
// blank, in any workout, finished or not. ctx cancels the work, db is the
// database, and userID, workoutID and entryID name the entry. It returns the
// updated entry, or a validation error over 4000 characters.
func UpdateEntryNotes(ctx context.Context, db *sql.DB, userID, workoutID, entryID int64, notes *string) (Entry, error) {
	n := optText(notes)
	if n != nil && len([]rune(*n)) > 4000 {
		return Entry{}, invalid("notes", "is at most 4000 characters")
	}
	res, err := db.ExecContext(ctx, `UPDATE workout_entries SET notes = ? WHERE id = ? AND workout_id = ? AND user_id = ?`, n, entryID, workoutID, userID)
	if err != nil {
		return Entry{}, err
	}
	if c, _ := res.RowsAffected(); c == 0 {
		return Entry{}, ErrNotFound
	}
	return GetEntry(ctx, db, userID, workoutID, entryID)
}

// entryIDs returns the entry ids of workoutID in position order. ctx cancels
// the query and tx is the caller's transaction.
func entryIDs(ctx context.Context, tx *sql.Tx, workoutID int64) ([]int64, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id FROM workout_entries WHERE workout_id = ? ORDER BY position`, workoutID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// setPositions numbers the entries of workoutID 1..n in the order of ids,
// moving them out of the way first so (workout_id, position) never collides.
// ctx cancels the work and tx is the caller's transaction. It returns the
// first error.
func setPositions(ctx context.Context, tx *sql.Tx, workoutID int64, ids []int64) error {
	if _, err := tx.ExecContext(ctx, `UPDATE workout_entries SET position = position + 100000 WHERE workout_id = ?`, workoutID); err != nil {
		return err
	}
	for i, id := range ids {
		if _, err := tx.ExecContext(ctx, `UPDATE workout_entries SET position = ? WHERE id = ?`, i+1, id); err != nil {
			return err
		}
	}
	return nil
}
