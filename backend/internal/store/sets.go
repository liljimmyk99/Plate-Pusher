package store

import (
	"context"
	"database/sql"
	"errors"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// NewSet is a set to log on an entry.
type NewSet struct {
	ClientID    *string
	VariantID   *int64 // superset entries: the member; isolated entries: the entry's variant (default)
	RoundNumber *int64 // superset entries only; default the member's next round
	Segments    []Segment
}

// entryRef is what set writes need to know about an entry.
type entryRef struct {
	id, workoutID int64
	status        string
	variantID     *int64
	supersetID    *int64
}

// getEntryRef returns the state and plan ids of one workout entry, or
// ErrNotFound. ctx cancels the query, q is the database or a transaction, and
// userID, workoutID and entryID name the entry.
func getEntryRef(ctx context.Context, q queryer, userID, workoutID, entryID int64) (entryRef, error) {
	var r entryRef
	var vid, sid sql.NullInt64
	err := q.QueryRowContext(ctx,
		`SELECT id, workout_id, status, variant_id, superset_id FROM workout_entries WHERE id = ? AND workout_id = ? AND user_id = ?`,
		entryID, workoutID, userID).Scan(&r.id, &r.workoutID, &r.status, &vid, &sid)
	if errors.Is(err, sql.ErrNoRows) {
		return entryRef{}, ErrNotFound
	}
	r.variantID, r.supersetID = nullInt(vid), nullInt(sid)
	return r, err
}

// GetEntry returns one entry of a workout with its plan and sets, or
// ErrNotFound. ctx cancels the query, q is the database or a transaction, and
// userID, workoutID and entryID name the entry.
func GetEntry(ctx context.Context, q queryer, userID, workoutID, entryID int64) (Entry, error) {
	if _, err := workoutState(ctx, q, userID, workoutID); err != nil {
		return Entry{}, err
	}
	entries, err := loadEntries(ctx, q, userID, workoutID)
	if err != nil {
		return Entry{}, err
	}
	for _, e := range entries {
		if e.ID == entryID {
			return e, nil
		}
	}
	return Entry{}, ErrNotFound
}

// checkSegments validates segs, the segments of one set, against the
// exercise's tracking type. It returns nil or a validation error.
func checkSegments(tracking string, segs []Segment) error {
	if len(segs) < 1 || len(segs) > domain.MaxDropSteps {
		return invalid("segments", "must have 1 to 10 segments")
	}
	for _, g := range segs {
		if e := domain.CheckWeight("segments.weight", g.Weight); e != nil {
			return schemeErr(e)
		}
		switch tracking {
		case domain.TrackingDuration:
			if g.Reps != nil || (g.Seconds == nil && !g.ToFailure) {
				return invalid("segments", "need seconds (not reps) for a duration exercise")
			}
			if g.Seconds != nil {
				if e := domain.CheckSeconds("segments.seconds", *g.Seconds); e != nil {
					return schemeErr(e)
				}
			}
			if len(segs) != 1 {
				return invalid("segments", "a duration set has one segment")
			}
		default:
			if g.Seconds != nil || (g.Reps == nil && !g.ToFailure) {
				return invalid("segments", "need reps (not seconds) for a weight × reps exercise")
			}
			if g.Reps != nil && (*g.Reps < 0 || *g.Reps > domain.MaxReps) {
				return invalid("segments.reps", "must be between 0 and 999")
			}
		}
	}
	return nil
}

// writeSegments replaces the segments of the logged set setID with segs,
// already checked. ctx cancels the work and tx is the caller's transaction. It
// returns the first error.
func writeSegments(ctx context.Context, tx *sql.Tx, setID int64, segs []Segment) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM set_segments WHERE logged_set_id = ?`, setID); err != nil {
		return err
	}
	for i, g := range segs {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO set_segments (logged_set_id, position, weight, reps, seconds, to_failure) VALUES (?, ?, ?, ?, ?, ?)`,
			setID, i+1, g.Weight, g.Reps, g.Seconds, g.ToFailure); err != nil {
			return err
		}
	}
	return nil
}

// variantTracking returns the tracking type of the variant variantID. ctx
// cancels the query and q is the database or a transaction.
func variantTracking(ctx context.Context, q queryer, variantID int64) (string, error) {
	var tracking string
	err := q.QueryRowContext(ctx, `SELECT va.tracking FROM variants v JOIN variations va ON va.id = v.variation_id WHERE v.id = ?`, variantID).Scan(&tracking)
	return tracking, err
}

// LogSet saves one set on an entry. With a client_id already used on this
// entry it saves nothing and reports created false. ctx cancels the work, db
// is the database, and userID, workoutID and entryID name the entry. n holds
// the set. It returns the entry and whether the set was created, or 409
// entry_skipped or set_exists.
func LogSet(ctx context.Context, db *sql.DB, userID, workoutID, entryID int64, n NewSet) (Entry, bool, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Entry{}, false, err
	}
	defer tx.Rollback()
	ref, err := getEntryRef(ctx, tx, userID, workoutID, entryID)
	if err != nil {
		return Entry{}, false, err
	}
	if n.ClientID != nil {
		if len(*n.ClientID) < 1 || len(*n.ClientID) > 64 {
			return Entry{}, false, invalid("client_id", "must be 1 to 64 characters")
		}
		if dup, err := exists(ctx, tx, `SELECT 1 FROM logged_sets WHERE entry_id = ? AND client_id = ?`, entryID, *n.ClientID); err != nil {
			return Entry{}, false, err
		} else if dup {
			tx.Rollback()
			e, err := GetEntry(ctx, db, userID, workoutID, entryID)
			return e, false, err
		}
	}
	finished, err := workoutState(ctx, tx, userID, workoutID)
	if err != nil {
		return Entry{}, false, err
	}
	if ref.status == EntrySkipped && !finished {
		return Entry{}, false, conflict("entry_skipped", "This entry was skipped. Unskip it to log sets.")
	}
	var variantID int64
	var round any
	var setNumber int64
	if ref.variantID != nil {
		if n.VariantID != nil && *n.VariantID != *ref.variantID {
			return Entry{}, false, invalid("variant_id", "must be the entry's variant")
		}
		if n.RoundNumber != nil {
			return Entry{}, false, invalid("round_number", "is only for superset entries")
		}
		variantID = *ref.variantID
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(max(set_number), 0) + 1 FROM logged_sets WHERE entry_id = ? AND variant_id = ?`,
			entryID, variantID).Scan(&setNumber); err != nil {
			return Entry{}, false, err
		}
	} else {
		if n.VariantID == nil {
			return Entry{}, false, invalid("variant_id", "is required for a superset entry")
		}
		member, err := exists(ctx, tx, `SELECT 1 FROM superset_members WHERE superset_id = ? AND variant_id = ?`, *ref.supersetID, *n.VariantID)
		if err != nil {
			return Entry{}, false, err
		}
		if !member {
			return Entry{}, false, invalid("variant_id", "must be a member of the entry's superset")
		}
		variantID = *n.VariantID
		if n.RoundNumber != nil {
			if *n.RoundNumber < 1 || *n.RoundNumber > domain.MaxSets {
				return Entry{}, false, invalid("round_number", "must be between 1 and 99")
			}
			setNumber = *n.RoundNumber
		} else if err := tx.QueryRowContext(ctx, `SELECT coalesce(max(set_number), 0) + 1 FROM logged_sets WHERE entry_id = ? AND variant_id = ?`,
			entryID, variantID).Scan(&setNumber); err != nil {
			return Entry{}, false, err
		}
		round = setNumber
	}
	tracking, err := variantTracking(ctx, tx, variantID)
	if err != nil {
		return Entry{}, false, err
	}
	if err := checkSegments(tracking, n.Segments); err != nil {
		return Entry{}, false, err
	}
	now := nowTS()
	res, err := tx.ExecContext(ctx,
		`INSERT INTO logged_sets (user_id, entry_id, variant_id, set_number, round_number, client_id, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, userID, entryID, variantID, setNumber, round, n.ClientID, now, now)
	if isUniqueViolation(err) {
		return Entry{}, false, conflict("set_exists", "That round is already logged for this member. Change that set instead.")
	}
	if err != nil {
		return Entry{}, false, err
	}
	setID, _ := res.LastInsertId()
	if err := writeSegments(ctx, tx, setID, n.Segments); err != nil {
		return Entry{}, false, err
	}
	if err := clearDecision(ctx, tx, userID, workoutID, entryID); err != nil {
		return Entry{}, false, err
	}
	if finished { // editing history: an entry with sets is done
		if _, err := tx.ExecContext(ctx, `UPDATE workout_entries SET status = 'done' WHERE id = ?`, entryID); err != nil {
			return Entry{}, false, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Entry{}, false, err
	}
	e, err := GetEntry(ctx, db, userID, workoutID, entryID)
	return e, true, err
}

// setRef returns the variant of one of the user's sets on the given workout
// entry, or ErrNotFound. ctx cancels the query, q is the database or a
// transaction, and userID, workoutID, entryID and setID name the set.
func setRef(ctx context.Context, q queryer, userID, workoutID, entryID, setID int64) (variantID int64, err error) {
	err = q.QueryRowContext(ctx,
		`SELECT s.variant_id FROM logged_sets s JOIN workout_entries we ON we.id = s.entry_id
		  WHERE s.id = ? AND s.entry_id = ? AND we.workout_id = ? AND s.user_id = ?`, setID, entryID, workoutID, userID).Scan(&variantID)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return variantID, err
}

// UpdateSet replaces a set's segments with segs. It never changes a target
// load. ctx cancels the work, db is the database, and userID, workoutID,
// entryID and setID name the set. It returns the updated entry, or
// ErrNotFound.
func UpdateSet(ctx context.Context, db *sql.DB, userID, workoutID, entryID, setID int64, segs []Segment) (Entry, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Entry{}, err
	}
	defer tx.Rollback()
	variantID, err := setRef(ctx, tx, userID, workoutID, entryID, setID)
	if err != nil {
		return Entry{}, err
	}
	tracking, err := variantTracking(ctx, tx, variantID)
	if err != nil {
		return Entry{}, err
	}
	if err := checkSegments(tracking, segs); err != nil {
		return Entry{}, err
	}
	if err := writeSegments(ctx, tx, setID, segs); err != nil {
		return Entry{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE logged_sets SET updated_at = ? WHERE id = ?`, nowTS(), setID); err != nil {
		return Entry{}, err
	}
	if err := clearDecision(ctx, tx, userID, workoutID, entryID); err != nil {
		return Entry{}, err
	}
	if err := tx.Commit(); err != nil {
		return Entry{}, err
	}
	return GetEntry(ctx, db, userID, workoutID, entryID)
}

// DeleteSet deletes a set. An isolated entry's remaining sets of that variant
// are renumbered 1..n; superset rounds keep their numbers. ctx cancels the
// work, db is the database, and userID, workoutID, entryID and setID name the
// set. It returns the updated entry, or ErrNotFound.
func DeleteSet(ctx context.Context, db *sql.DB, userID, workoutID, entryID, setID int64) (Entry, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Entry{}, err
	}
	defer tx.Rollback()
	variantID, err := setRef(ctx, tx, userID, workoutID, entryID, setID)
	if err != nil {
		return Entry{}, err
	}
	ref, err := getEntryRef(ctx, tx, userID, workoutID, entryID)
	if err != nil {
		return Entry{}, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM logged_sets WHERE id = ?`, setID); err != nil {
		return Entry{}, err
	}
	if ref.variantID != nil {
		if err := renumberSets(ctx, tx, entryID, variantID); err != nil {
			return Entry{}, err
		}
	}
	if err := clearDecision(ctx, tx, userID, workoutID, entryID); err != nil {
		return Entry{}, err
	}
	if finished, err := workoutState(ctx, tx, userID, workoutID); err != nil {
		return Entry{}, err
	} else if finished { // editing history: an entry left without sets is skipped
		if _, err := tx.ExecContext(ctx, `UPDATE workout_entries SET status = 'skipped'
			WHERE id = ? AND NOT EXISTS (SELECT 1 FROM logged_sets WHERE entry_id = ?)`, entryID, entryID); err != nil {
			return Entry{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Entry{}, err
	}
	return GetEntry(ctx, db, userID, workoutID, entryID)
}

// renumberSets sets set_number 1..n in order for an entry's variant, moving
// them out of the way first so the unique key never collides mid-update. ctx
// cancels the work, tx is the caller's transaction, and entryID and variantID
// pick the sets. It returns the first error.
func renumberSets(ctx context.Context, tx *sql.Tx, entryID, variantID int64) error {
	rows, err := tx.QueryContext(ctx, `SELECT id FROM logged_sets WHERE entry_id = ? AND variant_id = ? ORDER BY set_number`, entryID, variantID)
	if err != nil {
		return err
	}
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE logged_sets SET set_number = set_number + 100000 WHERE entry_id = ? AND variant_id = ?`, entryID, variantID); err != nil {
		return err
	}
	for i, id := range ids {
		if _, err := tx.ExecContext(ctx, `UPDATE logged_sets SET set_number = ? WHERE id = ?`, i+1, id); err != nil {
			return err
		}
	}
	return nil
}

// clearDecision forgets an entry's answer to its target prompt when its sets
// change mid-workout, so the prompt is asked again. History edits keep it:
// editing a past workout never prompts a target change. ctx cancels the work,
// tx is the caller's transaction, and userID, workoutID and entryID name the
// entry. It returns the write's error.
func clearDecision(ctx context.Context, tx *sql.Tx, userID, workoutID, entryID int64) error {
	_, err := tx.ExecContext(ctx,
		`UPDATE workout_entries SET target_decision = NULL WHERE id = ? AND user_id = ?
		    AND EXISTS (SELECT 1 FROM workouts WHERE id = ? AND finished_at IS NULL)`, entryID, userID, workoutID)
	return err
}
