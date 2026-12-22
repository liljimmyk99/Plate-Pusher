package store

import (
	"context"
	"database/sql"
	"strconv"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// shorthandErr returns 400 invalid_shorthand, saying what the issue is.
func shorthandErr(issue string) error {
	return &RuleError{Status: 400, Code: "invalid_shorthand", Message: "Can't read that shorthand: " + issue + ".", Field: "shorthand", Issue: issue}
}

// ExpandShorthand parses shorthand and logs its sets on an isolated entry in
// one transaction. With a client id, set i is saved as "<client>-i"; a retry
// saves nothing and reports created false. ctx cancels the work, db is the
// database, and userID, workoutID and entryID name the entry. input is the
// shorthand and clientID the optional client id. It returns the updated entry
// and whether sets were created, or 400 invalid_shorthand.
func ExpandShorthand(ctx context.Context, db *sql.DB, userID, workoutID, entryID int64, input string, clientID *string) (Entry, bool, error) {
	if clientID != nil && (len(*clientID) < 1 || len(*clientID) > 56) {
		return Entry{}, false, invalid("client_id", "must be 1 to 56 characters")
	}
	exp, perr := domain.ParseShorthand(input)
	if perr != nil {
		return Entry{}, false, shorthandErr(perr.Error())
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Entry{}, false, err
	}
	defer tx.Rollback()
	ref, err := getEntryRef(ctx, tx, userID, workoutID, entryID)
	if err != nil {
		return Entry{}, false, err
	}
	if ref.variantID == nil {
		return Entry{}, false, invalid("entry_id", "log a superset round by round")
	}
	if clientID != nil {
		if dup, err := exists(ctx, tx, `SELECT 1 FROM logged_sets WHERE entry_id = ? AND client_id = ?`, entryID, *clientID+"-1"); err != nil {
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
	var tracking, load string
	if err := tx.QueryRowContext(ctx, `SELECT va.tracking, va.load FROM variants v JOIN variations va ON va.id = v.variation_id WHERE v.id = ?`,
		*ref.variantID).Scan(&tracking, &load); err != nil {
		return Entry{}, false, err
	}
	switch {
	case exp.Duration && tracking != domain.TrackingDuration:
		return Entry{}, false, shorthandErr("this exercise is logged in reps, like 3x10 @135")
	case !exp.Duration && !exp.Either && tracking == domain.TrackingDuration:
		return Entry{}, false, shorthandErr("this exercise is timed, like 3x60s")
	case exp.Bodyweight && load != domain.LoadBodyweight:
		return Entry{}, false, shorthandErr("BW is for bodyweight exercises")
	}
	var next int64
	if err := tx.QueryRowContext(ctx, `SELECT coalesce(max(set_number), 0) FROM logged_sets WHERE entry_id = ? AND variant_id = ?`,
		entryID, *ref.variantID).Scan(&next); err != nil {
		return Entry{}, false, err
	}
	now := nowTS()
	for i, set := range exp.Sets {
		segs := make([]Segment, len(set))
		for j, g := range set {
			segs[j] = Segment{Weight: g.Weight, Reps: g.Reps, Seconds: g.Seconds, ToFailure: g.ToFailure}
		}
		if err := checkSegments(tracking, segs); err != nil {
			return Entry{}, false, err
		}
		var cid any
		if clientID != nil {
			cid = *clientID + "-" + strconv.Itoa(i+1)
		}
		res, err := tx.ExecContext(ctx,
			`INSERT INTO logged_sets (user_id, entry_id, variant_id, set_number, client_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			userID, entryID, *ref.variantID, next+int64(i)+1, cid, now, now)
		if err != nil {
			return Entry{}, false, err
		}
		setID, _ := res.LastInsertId()
		if err := writeSegments(ctx, tx, setID, segs); err != nil {
			return Entry{}, false, err
		}
	}
	if err := clearDecision(ctx, tx, userID, workoutID, entryID); err != nil {
		return Entry{}, false, err
	}
	if finished {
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
