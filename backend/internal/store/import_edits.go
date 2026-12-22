package store

// Editing rows in import review (use case 12): edit, skip, restore and revert
// many rows at once, with a step history. Nothing here writes to the log or
// changes the uploaded file, and cell contents are never logged.

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/liljimmyk99/plate-pusher/backend/internal/imports"
)

// Review actions, matching the spec's ImportEditAction.
const (
	editActionEdit    = "edit"
	editActionSkip    = "skip"
	editActionRestore = "restore"
	editActionRevert  = "revert"
)

// History caps per import; the oldest steps are dropped past either. Variables
// so tests can lower them.
var (
	maxEditSteps     = 100
	maxEditSnapshots = 200_000
	// maxEditedPayload caps the stored rows of an import an edit may grow to:
	// a short Amount can expand into many sets on every selected row.
	maxEditedPayload = 16 << 20
)

// RowChanges are the cells an edit sets, in the import grammar. A nil field is
// left alone; "" clears the cell.
type RowChanges struct {
	Date, Routine, Name, Amount, Weight, Notes *string
}

// HistoryState is what the history allows next.
type HistoryState struct {
	CanUndo, CanRedo bool
}

// EditStep is one step of the history.
type EditStep struct {
	ID          int64 // increasing within the import
	Action      string
	Fields      []string
	RowsChanged int
	CreatedAt   string
	Undone      bool
}

// EditHistory is the steps (newest first) and what is possible next. Trimmed:
// the oldest steps have been dropped.
type EditHistory struct {
	HistoryState
	Items   []EditStep
	Trimmed bool
}

// EditResult is what an action did. StillWithProblems counts the changed rows
// that are to be imported but can't be read.
type EditResult struct {
	Changed           int
	StillWithProblems int
	History           HistoryState
}

// rowMutator turns a row into its new state.
type rowMutator func(cur imports.Parsed, rec ImportStored) imports.Parsed

// EditImportRows sets the given cells on the rows and reads each one again. An
// undated import ignores Date (review asks for one date). A row whose cells
// don't change is left as it is; one edited back to the file's cells is no
// longer marked edited. The skipped mark stays. ctx cancels the work, db is
// the database, userID is the signed-in user and id is the import; lines name
// the rows and ch the cells to set. It returns what changed and the history
// state.
func EditImportRows(ctx context.Context, db *sql.DB, userID, id int64, lines []int, ch RowChanges) (EditResult, error) {
	if ch == (RowChanges{}) {
		return EditResult{}, invalid("changes", "must set at least one field")
	}
	fields := func(rec ImportStored) []string {
		out := []string{}
		for _, f := range []struct {
			name string
			set  bool
		}{
			{"date", ch.Date != nil && rec.HasDates}, {"routine", ch.Routine != nil}, {"name", ch.Name != nil},
			{"amount", ch.Amount != nil}, {"weight", ch.Weight != nil}, {"notes", ch.Notes != nil},
		} {
			if f.set {
				out = append(out, f.name)
			}
		}
		return out
	}
	return applyToRows(ctx, db, userID, id, editActionEdit, fields, lines, func(cur imports.Parsed, rec ImportStored) imports.Parsed {
		return editRow(cur, rec, ch)
	})
}

// editRow returns the row cur with the changes ch made and its cells read
// again. rec is its import, which decides whether Date counts and whether the
// pasted-text rules apply.
func editRow(cur imports.Parsed, rec ImportStored, ch RowChanges) imports.Parsed {
	cells := cur.Row
	set := func(dst, v *string) {
		if v != nil {
			*dst = *v
		}
	}
	if rec.HasDates {
		set(&cells.Date, ch.Date)
	}
	set(&cells.Routine, ch.Routine)
	set(&cells.Name, ch.Name)
	set(&cells.Amount, ch.Amount)
	set(&cells.Weight, ch.Weight)
	set(&cells.Notes, ch.Notes)
	if cells == cur.Row {
		return cur
	}
	next := imports.ParseEdited(cells, rec.Pasted)
	if next.Row == cur.Row {
		return cur
	}
	// The file's cells, kept from the first edit. A row edited before they
	// were kept has none.
	original := cur.Original
	if original == nil && !cur.Edited {
		file := cur.Row
		original = &file
	}
	if original != nil && next.Row == *original {
		next = imports.ParseRow(*original)
	} else {
		next.Original = original
	}
	next.Skipped = cur.Skipped
	return next
}

// SkipImportRows leaves the rows on these lines out of the import. ctx cancels
// the work, db is the database, userID is the signed-in user and id is the
// import. It returns what changed and the history state.
func SkipImportRows(ctx context.Context, db *sql.DB, userID, id int64, lines []int) (EditResult, error) {
	return applyToRows(ctx, db, userID, id, editActionSkip, nil, lines, func(cur imports.Parsed, _ ImportStored) imports.Parsed {
		cur.Skipped = true
		return cur
	})
}

// RestoreImportRows puts the skipped rows on these lines back. ctx cancels the
// work, db is the database, userID is the signed-in user and id is the import.
// It returns what changed and the history state.
func RestoreImportRows(ctx context.Context, db *sql.DB, userID, id int64, lines []int) (EditResult, error) {
	return applyToRows(ctx, db, userID, id, editActionRestore, nil, lines, func(cur imports.Parsed, _ ImportStored) imports.Parsed {
		cur.Skipped = false
		return cur
	})
}

// RevertImportRows puts the rows on these lines back to the file's cells and
// clears their edited mark. The skipped mark stays. ctx cancels the work, db
// is the database, userID is the signed-in user and id is the import. It
// returns what changed and the history state.
func RevertImportRows(ctx context.Context, db *sql.DB, userID, id int64, lines []int) (EditResult, error) {
	return applyToRows(ctx, db, userID, id, editActionRevert, nil, lines, func(cur imports.Parsed, _ ImportStored) imports.Parsed {
		if cur.Original == nil {
			return cur
		}
		next := imports.ParseRow(*cur.Original)
		next.Skipped = cur.Skipped
		return next
	})
}

// reviewImport returns the user's import with this id if it is still in
// review; otherwise ErrNotFound or 409 import_not_in_review. ctx cancels the
// query, q is the database or a transaction, and userID is the owner.
func reviewImport(ctx context.Context, q queryer, userID, id int64) (ImportStored, error) {
	rec, err := GetImport(ctx, q, userID, id)
	if err != nil {
		return rec, err
	}
	if rec.Status != ImportReview {
		return rec, conflict("import_not_in_review", "This import has already been imported.")
	}
	return rec, nil
}

// rowIndex returns the index in rows of each line number.
func rowIndex(rows []imports.Parsed) map[int]int {
	out := make(map[int]int, len(rows))
	for i, p := range rows {
		out[p.Row.Line] = i
	}
	return out
}

// stillWithProblem reports whether p can't be read and isn't skipped.
func stillWithProblem(p imports.Parsed) bool { return p.Problem != "" && !p.Skipped }

// saveRows stores the rows of rec, an import in review, and its skipped count.
// ctx cancels the work, tx is the caller's transaction and userID is the
// owner. It returns the stored payload's size in bytes.
func saveRows(ctx context.Context, tx *sql.Tx, userID int64, rec ImportStored) (int, error) {
	payload, err := json.Marshal(importPayload{Rows: rec.Rows, DateHint: rec.DateHint, RoutineHint: rec.RoutineHint, Pasted: rec.Pasted})
	if err != nil {
		return 0, err
	}
	skipped := 0
	for _, p := range rec.Rows {
		if p.Skipped {
			skipped++
		}
	}
	_, err = tx.ExecContext(ctx, `UPDATE imports SET payload = ?, skipped_rows = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'review'`,
		string(payload), skipped, nowTS(), rec.ID, userID)
	return len(payload), err
}

// applyToRows runs an action on the named rows in one transaction and records
// one history step for those that changed. ctx cancels the work, db is the
// database, userID is the signed-in user and id is the import, action the
// step's name, lines the rows, and mutate returns a row's new state. fields
// lists the changed cells for the history, and is nil unless it is an edit. It
// returns what changed and the history state, or 400 import_too_large.
func applyToRows(ctx context.Context, db *sql.DB, userID, id int64, action string,
	fields func(ImportStored) []string, lines []int, mutate rowMutator) (EditResult, error) {
	var res EditResult
	if len(lines) == 0 {
		return res, invalid("lines", "must name at least one row")
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return res, err
	}
	defer tx.Rollback()
	rec, err := reviewImport(ctx, tx, userID, id)
	if err != nil {
		return res, err
	}
	at := rowIndex(rec.Rows)
	seen := map[int]bool{}
	var before []imports.Parsed
	for _, line := range lines {
		i, ok := at[line]
		if !ok {
			return res, invalid("lines", "has a line that isn't a row of this import")
		}
		if seen[line] {
			continue
		}
		seen[line] = true
		cur := rec.Rows[i]
		next := mutate(cur, rec)
		if next.Row == cur.Row && next.Skipped == cur.Skipped && next.Edited == cur.Edited {
			continue
		}
		before = append(before, cur)
		rec.Rows[i] = next
		if stillWithProblem(next) {
			res.StillWithProblems++
		}
	}
	res.Changed = len(before)

	if len(before) > 0 {
		names := []string{}
		if fields != nil {
			names = fields(rec)
		}
		if err := addStep(ctx, tx, userID, id, action, names, before); err != nil {
			return res, err
		}
		size, err := saveRows(ctx, tx, userID, rec)
		if err != nil {
			return res, err
		}
		if action == editActionEdit && size > maxEditedPayload {
			return res, badRequest("import_too_large", "That edit would make the import too large. Use fewer sets or change fewer rows.")
		}
	}
	if res.History, err = historyState(ctx, tx, userID, id); err != nil {
		return res, err
	}
	return res, tx.Commit()
}

// addStep records a step, which ends any redo, and drops the oldest steps
// while the import is over a cap. ctx cancels the work, tx is the caller's
// transaction and userID is the owner. id is the import, action and fields
// describe the step, and before holds the changed rows as they were. It
// returns the first error.
func addStep(ctx context.Context, tx *sql.Tx, userID, id int64, action string, fields []string, before []imports.Parsed) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM import_edits WHERE import_id = ? AND user_id = ? AND undone = 1`, id, userID); err != nil {
		return err
	}
	fj, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	rows, err := json.Marshal(before)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO import_edits (import_id, user_id, seq, action, fields, rows_changed, rows)
		 VALUES (?, ?, (SELECT coalesce(max(seq), 0) + 1 FROM import_edits WHERE import_id = ? AND user_id = ?), ?, ?, ?, ?)`,
		id, userID, id, userID, action, string(fj), len(before), string(rows)); err != nil {
		return err
	}
	// Keep the newest steps within both caps.
	_, err = tx.ExecContext(ctx,
		`DELETE FROM import_edits WHERE import_id = ? AND user_id = ? AND id IN (
		   SELECT id FROM (
		     SELECT id, row_number() OVER newest AS steps, sum(rows_changed) OVER newest AS snapshots
		       FROM import_edits WHERE import_id = ? AND user_id = ?
		     WINDOW newest AS (ORDER BY seq DESC ROWS UNBOUNDED PRECEDING))
		    WHERE steps > ? OR snapshots > ?)`,
		id, userID, id, userID, maxEditSteps, maxEditSnapshots)
	return err
}

// historyState returns whether the import id has a step to undo or redo. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner.
func historyState(ctx context.Context, q queryer, userID, id int64) (HistoryState, error) {
	var h HistoryState
	err := q.QueryRowContext(ctx,
		`SELECT EXISTS (SELECT 1 FROM import_edits WHERE import_id = ? AND user_id = ? AND undone = 0),
		        EXISTS (SELECT 1 FROM import_edits WHERE import_id = ? AND user_id = ? AND undone = 1)`,
		id, userID, id, userID).Scan(&h.CanUndo, &h.CanRedo)
	return h, err
}

// ImportHistoryState returns whether an import's history has a step to undo or
// redo. Both are false once it has been imported. ctx cancels the work, db is
// the database, userID is the signed-in user and id is the import.
func ImportHistoryState(ctx context.Context, db *sql.DB, userID, id int64) (HistoryState, error) {
	return historyState(ctx, db, userID, id)
}

// ImportEdits returns the history of an import in review, newest step first.
// ctx cancels the work, db is the database, userID is the signed-in user and
// id is the import.
func ImportEdits(ctx context.Context, db *sql.DB, userID, id int64) (EditHistory, error) {
	h := EditHistory{Items: []EditStep{}}
	if _, err := reviewImport(ctx, db, userID, id); err != nil {
		return h, err
	}
	rows, err := db.QueryContext(ctx,
		`SELECT seq, action, fields, rows_changed, created_at, undone FROM import_edits
		  WHERE import_id = ? AND user_id = ? ORDER BY seq DESC`, id, userID)
	if err != nil {
		return h, err
	}
	defer rows.Close()
	for rows.Next() {
		var s EditStep
		var fields string
		if err := rows.Scan(&s.ID, &s.Action, &fields, &s.RowsChanged, &s.CreatedAt, &s.Undone); err != nil {
			return h, err
		}
		if err := json.Unmarshal([]byte(fields), &s.Fields); err != nil {
			return h, err
		}
		if s.Undone {
			h.CanRedo = true
		} else {
			h.CanUndo = true
		}
		h.Items = append(h.Items, s)
	}
	// Steps are numbered from 1 and only dropped from the old end by a cap.
	if n := len(h.Items); n > 0 {
		h.Trimmed = h.Items[n-1].ID > 1
	}
	return h, rows.Err()
}

// UndoImportEdit puts back the rows of the latest step. Only that one step is
// kept for redo: an earlier undone step is dropped. ctx cancels the work, db
// is the database, userID is the signed-in user and id is the import. It
// returns what changed, or a validation error when there is nothing to undo.
func UndoImportEdit(ctx context.Context, db *sql.DB, userID, id int64) (EditResult, error) {
	return swapStep(ctx, db, userID, id, false)
}

// RedoImportEdit brings back the step that was just undone. ctx cancels the
// work, db is the database, userID is the signed-in user and id is the import.
// It returns what changed, or a validation error when there is nothing to
// redo.
func RedoImportEdit(ctx context.Context, db *sql.DB, userID, id int64) (EditResult, error) {
	return swapStep(ctx, db, userID, id, true)
}

// swapStep exchanges the stored rows of the latest step with the live ones:
// the latest undone step when redo is true, else the latest done one. ctx
// cancels the work, db is the database, userID is the signed-in user and id is
// the import. It returns what changed, or a validation error when there is no
// such step.
func swapStep(ctx context.Context, db *sql.DB, userID, id int64, redo bool) (EditResult, error) {
	var res EditResult
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return res, err
	}
	defer tx.Rollback()
	rec, err := reviewImport(ctx, tx, userID, id)
	if err != nil {
		return res, err
	}
	var stepID int64
	var stored string
	err = tx.QueryRowContext(ctx,
		`SELECT id, rows FROM import_edits WHERE import_id = ? AND user_id = ? AND undone = ? ORDER BY seq DESC LIMIT 1`,
		id, userID, redo).Scan(&stepID, &stored)
	if errors.Is(err, sql.ErrNoRows) {
		if redo {
			return res, invalid("history", "has nothing to redo")
		}
		return res, invalid("history", "has nothing to undo")
	}
	if err != nil {
		return res, err
	}
	var theirs []imports.Parsed
	if err := json.Unmarshal([]byte(stored), &theirs); err != nil {
		return res, err
	}
	at := rowIndex(rec.Rows)
	live := make([]imports.Parsed, 0, len(theirs))
	for _, p := range theirs {
		i, ok := at[p.Row.Line]
		if !ok {
			return res, errors.New("import history names a missing row")
		}
		live = append(live, rec.Rows[i])
		rec.Rows[i] = p
		if stillWithProblem(p) {
			res.StillWithProblems++
		}
	}
	res.Changed = len(theirs)
	other, err := json.Marshal(live)
	if err != nil {
		return res, err
	}
	if !redo {
		if _, err := tx.ExecContext(ctx, `DELETE FROM import_edits WHERE import_id = ? AND user_id = ? AND undone = 1`, id, userID); err != nil {
			return res, err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE import_edits SET rows = ?, undone = ? WHERE id = ? AND user_id = ?`,
		string(other), !redo, stepID, userID); err != nil {
		return res, err
	}
	if _, err := saveRows(ctx, tx, userID, rec); err != nil {
		return res, err
	}
	if res.History, err = historyState(ctx, tx, userID, id); err != nil {
		return res, err
	}
	return res, tx.Commit()
}
