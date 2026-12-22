package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// RoutineGroup is a folder of routines, usually one per split day.
type RoutineGroup struct {
	ID        int64
	Name      string
	SortOrder int64
}

// Routine is a routine with its derived list fields.
type Routine struct {
	ID        int64
	Name      string
	GroupID   *int64
	SortOrder int64
	Notes     *string
	ItemCount int64
	LastDone  *string
	CreatedAt string
	UpdatedAt string
	Suggested bool
}

// RoutineItem is one item: an isolated variant or a superset.
type RoutineItem struct {
	ID       int64
	Position int64
	Variant  *Variant
	Superset *Superset
}

// RoutineDetail is a routine with its items in order.
type RoutineDetail struct {
	Routine
	Items []RoutineItem
}

// ItemInput is one item to write: exactly one of VariantID or SupersetID.
type ItemInput struct {
	VariantID  *int64
	SupersetID *int64
}

// NewRoutine is what CreateRoutine needs.
type NewRoutine struct {
	Name     string
	GroupID  *int64
	Notes    *string
	Items    []ItemInput
	CopyFrom *int64
}

// RoutinePatch changes only the fields that are set.
type RoutinePatch struct {
	Name     *string
	NotesSet bool
	Notes    *string
	GroupSet bool
	GroupID  *int64 // nil with GroupSet: No group
}

var errRoutineGroupExists = conflict("routine_group_exists", "A routine group with this name already exists.")

// lastDoneSQL is a routine's last finished workout date (r is the routines
// alias). A workout in progress doesn't count until it is finished.
const lastDoneSQL = `(SELECT max(w.date) FROM workouts w WHERE w.routine_id = r.id AND w.finished_at IS NOT NULL)`

// ---- Routine groups ----

// ListRoutineGroups returns the user's routine groups in their order. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner.
func ListRoutineGroups(ctx context.Context, q queryer, userID int64) ([]RoutineGroup, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, name, sort_order FROM routine_groups WHERE user_id = ? ORDER BY sort_order, id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RoutineGroup{}
	for rows.Next() {
		var g RoutineGroup
		if err := rows.Scan(&g.ID, &g.Name, &g.SortOrder); err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

// getRoutineGroup returns the user's routine group with this id, or
// ErrNotFound. ctx cancels the query, q is the database or a transaction, and
// userID is the owner.
func getRoutineGroup(ctx context.Context, q queryer, userID, id int64) (RoutineGroup, error) {
	var g RoutineGroup
	err := q.QueryRowContext(ctx, `SELECT id, name, sort_order FROM routine_groups WHERE id = ? AND user_id = ?`, id, userID).
		Scan(&g.ID, &g.Name, &g.SortOrder)
	if errors.Is(err, sql.ErrNoRows) {
		return RoutineGroup{}, ErrNotFound
	}
	return g, err
}

// createRoutineGroupTx adds a group called name at the end of the order and
// returns its id, or 409 routine_group_exists. ctx cancels the query, q is the
// database or a transaction, and userID is the owner.
func createRoutineGroupTx(ctx context.Context, q queryer, userID int64, name string) (int64, error) {
	n, err := cleanName("name", name)
	if err != nil {
		return 0, err
	}
	res, err := q.ExecContext(ctx,
		`INSERT INTO routine_groups (user_id, name, sort_order)
		 VALUES (?, ?, (SELECT coalesce(max(sort_order), 0) + 1 FROM routine_groups WHERE user_id = ?))`, userID, n, userID)
	if isUniqueViolation(err) {
		return 0, errRoutineGroupExists
	}
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// CreateRoutineGroup adds a group called name at the end of the order and
// returns it, or 409 routine_group_exists. ctx cancels the work, db is the
// database and userID is the signed-in user.
func CreateRoutineGroup(ctx context.Context, db *sql.DB, userID int64, name string) (RoutineGroup, error) {
	id, err := createRoutineGroupTx(ctx, db, userID, name)
	if err != nil {
		return RoutineGroup{}, err
	}
	return getRoutineGroup(ctx, db, userID, id)
}

// RenameRoutineGroup renames a group to name. ctx cancels the work, db is the
// database, userID is the signed-in user and id is the group. It returns the
// updated group, ErrNotFound when it isn't one of the user's, or 409
// routine_group_exists.
func RenameRoutineGroup(ctx context.Context, db *sql.DB, userID, id int64, name string) (RoutineGroup, error) {
	n, err := cleanName("name", name)
	if err != nil {
		return RoutineGroup{}, err
	}
	res, err := db.ExecContext(ctx, `UPDATE routine_groups SET name = ? WHERE id = ? AND user_id = ?`, n, id, userID)
	if isUniqueViolation(err) {
		return RoutineGroup{}, errRoutineGroupExists
	}
	if err != nil {
		return RoutineGroup{}, err
	}
	if c, _ := res.RowsAffected(); c == 0 {
		return RoutineGroup{}, ErrNotFound
	}
	return getRoutineGroup(ctx, db, userID, id)
}

// DeleteRoutineGroup deletes a group; its routines move to No group, after the
// routines already there, in the same transaction. ctx cancels the work, db is
// the database, userID is the signed-in user and id is the group. It returns
// ErrNotFound when it isn't one of the user's.
func DeleteRoutineGroup(ctx context.Context, db *sql.DB, userID, id int64) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := getRoutineGroup(ctx, tx, userID, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE routines SET group_id = NULL,
		        sort_order = sort_order + (SELECT coalesce(max(sort_order), 0) FROM routines WHERE user_id = ? AND group_id IS NULL)
		  WHERE group_id = ? AND user_id = ?`, userID, id, userID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM routine_groups WHERE id = ? AND user_id = ?`, id, userID); err != nil {
		return err
	}
	return tx.Commit()
}

// ReorderRoutineGroups sets the order of the groups; ids must list every group
// once, or it returns a validation error. ctx cancels the work, db is the
// database and userID is the signed-in user.
func ReorderRoutineGroups(ctx context.Context, db *sql.DB, userID int64, ids []int64) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := reorder(ctx, tx, "routine_groups", "user_id = ?", []any{userID}, ids); err != nil {
		return err
	}
	return tx.Commit()
}

// ---- Routines ----

const routineSelect = `SELECT r.id, r.name, r.group_id, r.sort_order, r.notes,
       (SELECT count(*) FROM routine_items i WHERE i.routine_id = r.id), ` + lastDoneSQL + `, r.created_at, r.updated_at
  FROM routines r LEFT JOIN routine_groups g ON g.id = r.group_id`

// routineOrder is the user's order: groups in order, then No group, then
// each group's routine order.
const routineOrder = ` ORDER BY r.group_id IS NULL, g.sort_order, g.id, r.sort_order, r.id`

// suggestedRoutine returns the id of the routine to suggest, or 0 when there
// is none: among routines with items, the one gone longest without being done,
// never-done first, ties by the user's order. Computed on read, never stored.
// ctx cancels the query, q is the database or a transaction, and userID is the
// owner.
func suggestedRoutine(ctx context.Context, q queryer, userID int64) (int64, error) {
	var id int64
	err := q.QueryRowContext(ctx, `SELECT id FROM (
	    SELECT r.id, `+lastDoneSQL+` AS last_done, r.group_id IS NULL AS no_group, g.sort_order AS g_order, g.id AS g_id, r.sort_order AS r_order
	      FROM routines r LEFT JOIN routine_groups g ON g.id = r.group_id
	     WHERE r.user_id = ? AND EXISTS (SELECT 1 FROM routine_items i WHERE i.routine_id = r.id))
	  ORDER BY last_done IS NOT NULL, last_done, no_group, g_order, g_id, r_order, id LIMIT 1`, userID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	return id, err
}

// loadRoutines returns the user's routines matching where, in their order,
// without their items. ctx cancels the query, q is the database or a
// transaction, and userID is the owner. where is a constant "AND …" clause on
// r (or empty) and args are its arguments.
func loadRoutines(ctx context.Context, q queryer, userID int64, where string, args ...any) ([]Routine, error) {
	rows, err := q.QueryContext(ctx, routineSelect+` WHERE r.user_id = ? `+where+routineOrder, append([]any{userID}, args...)...)
	if err != nil {
		return nil, err
	}
	out := []Routine{}
	for rows.Next() {
		var r Routine
		var group sql.NullInt64
		var notes, last sql.NullString
		if err := rows.Scan(&r.ID, &r.Name, &group, &r.SortOrder, &notes, &r.ItemCount, &last, &r.CreatedAt, &r.UpdatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		r.GroupID, r.Notes, r.LastDone = nullInt(group), nullStr(notes), nullStr(last)
		out = append(out, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	sid, err := suggestedRoutine(ctx, q, userID)
	if err != nil {
		return nil, err
	}
	for i := range out {
		out[i].Suggested = out[i].ID == sid
	}
	return out, nil
}

// ListRoutines returns the user's routines in their order, without their
// items. ctx cancels the work, db is the database and userID is the signed-in
// user.
func ListRoutines(ctx context.Context, db *sql.DB, userID int64) ([]Routine, error) {
	return loadRoutines(ctx, db, userID, "")
}

// GetRoutine returns the user's routine with this id and its items, or
// ErrNotFound. ctx cancels the query, q is the database or a transaction, and
// userID is the owner.
func GetRoutine(ctx context.Context, q queryer, userID, id int64) (RoutineDetail, error) {
	rs, err := loadRoutines(ctx, q, userID, `AND r.id = ?`, id)
	if err != nil {
		return RoutineDetail{}, err
	}
	if len(rs) == 0 {
		return RoutineDetail{}, ErrNotFound
	}
	d := RoutineDetail{Routine: rs[0], Items: []RoutineItem{}}
	rows, err := q.QueryContext(ctx,
		`SELECT id, position, variant_id, superset_id FROM routine_items WHERE routine_id = ? AND user_id = ? ORDER BY position`, id, userID)
	if err != nil {
		return RoutineDetail{}, err
	}
	var variantIDs, supersetIDs []any
	type raw struct {
		item RoutineItem
		vid  sql.NullInt64
		sid  sql.NullInt64
	}
	var raws []raw
	for rows.Next() {
		var r raw
		if err := rows.Scan(&r.item.ID, &r.item.Position, &r.vid, &r.sid); err != nil {
			rows.Close()
			return RoutineDetail{}, err
		}
		if r.vid.Valid {
			variantIDs = append(variantIDs, r.vid.Int64)
		}
		if r.sid.Valid {
			supersetIDs = append(supersetIDs, r.sid.Int64)
		}
		raws = append(raws, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return RoutineDetail{}, err
	}
	variants := map[int64]Variant{}
	if len(variantIDs) > 0 {
		vs, err := loadVariants(ctx, q, userID, `AND v.id IN (`+placeholders(len(variantIDs))+`)`, variantIDs...)
		if err != nil {
			return RoutineDetail{}, err
		}
		for _, v := range vs {
			variants[v.ID] = v
		}
	}
	supersets := map[int64]Superset{}
	if len(supersetIDs) > 0 {
		ss, err := loadSupersets(ctx, q, userID, `AND s.id IN (`+placeholders(len(supersetIDs))+`)`, supersetIDs...)
		if err != nil {
			return RoutineDetail{}, err
		}
		for _, s := range ss {
			supersets[s.ID] = s
		}
	}
	for _, r := range raws {
		it := r.item
		if r.vid.Valid {
			v := variants[r.vid.Int64]
			it.Variant = &v
		} else {
			s := supersets[r.sid.Int64]
			it.Superset = &s
		}
		d.Items = append(d.Items, it)
	}
	return d, nil
}

// checkRoutineGroup checks the optional group id of a request: it returns nil
// when groupID is nil or one of the user's groups, else a validation error,
// never ErrNotFound. ctx cancels the query, q is the database or a
// transaction, and userID is the owner.
func checkRoutineGroup(ctx context.Context, q queryer, userID int64, groupID *int64) error {
	if groupID == nil {
		return nil
	}
	if _, err := getRoutineGroup(ctx, q, userID, *groupID); errors.Is(err, ErrNotFound) {
		return invalid("group_id", "is not one of your routine groups")
	} else if err != nil {
		return err
	}
	return nil
}

// nextRoutineOrder returns the sort order for a routine added at the end of
// the group groupID (nil: No group). ctx cancels the query, q is the database
// or a transaction, and userID is the owner.
func nextRoutineOrder(ctx context.Context, q queryer, userID int64, groupID *int64) (int64, error) {
	var n int64
	err := q.QueryRowContext(ctx, `SELECT coalesce(max(sort_order), 0) + 1 FROM routines WHERE user_id = ? AND group_id IS ?`, userID, groupID).Scan(&n)
	return n, err
}

// readItems returns the current items of the routine routineID as inputs, in
// order. ctx cancels the query, q is the database or a transaction, and userID
// is the owner.
func readItems(ctx context.Context, q queryer, userID, routineID int64) ([]ItemInput, error) {
	rows, err := q.QueryContext(ctx, `SELECT variant_id, superset_id FROM routine_items WHERE routine_id = ? AND user_id = ? ORDER BY position`, routineID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ItemInput{}
	for rows.Next() {
		var v, s sql.NullInt64
		if err := rows.Scan(&v, &s); err != nil {
			return nil, err
		}
		out = append(out, ItemInput{VariantID: nullInt(v), SupersetID: nullInt(s)})
	}
	return out, rows.Err()
}

// sameItems reports whether the item lists a and b hold the same variants and
// supersets in the same order.
func sameItems(a, b []ItemInput) bool {
	if len(a) != len(b) {
		return false
	}
	eq := func(x, y *int64) bool { return (x == nil && y == nil) || (x != nil && y != nil && *x == *y) }
	for i := range a {
		if !eq(a[i].VariantID, b[i].VariantID) || !eq(a[i].SupersetID, b[i].SupersetID) {
			return false
		}
	}
	return true
}

// writeItems validates items and writes them to the routine routineID,
// replacing any. ctx cancels the work, tx is the caller's transaction and
// userID is the owner. It returns a validation error for more than 100 items
// or one that isn't a variant or superset of the user's.
func writeItems(ctx context.Context, tx *sql.Tx, userID, routineID int64, items []ItemInput) error {
	if len(items) > 100 {
		return invalid("items", "are at most 100")
	}
	for _, it := range items {
		switch {
		case it.VariantID != nil && it.SupersetID == nil:
			ok, err := exists(ctx, tx, `SELECT 1 FROM variants WHERE id = ? AND user_id = ? AND superset_id IS NULL`, *it.VariantID, userID)
			if err != nil {
				return err
			}
			if !ok {
				return invalid("items", "variant_id must be one of your isolated variants")
			}
		case it.SupersetID != nil && it.VariantID == nil:
			ok, err := exists(ctx, tx, `SELECT 1 FROM supersets WHERE id = ? AND user_id = ?`, *it.SupersetID, userID)
			if err != nil {
				return err
			}
			if !ok {
				return invalid("items", "superset_id must be one of your supersets")
			}
		default:
			return invalid("items", "each needs exactly one of variant_id or superset_id")
		}
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM routine_items WHERE routine_id = ? AND user_id = ?`, routineID, userID); err != nil {
		return err
	}
	for i, it := range items {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO routine_items (routine_id, user_id, position, variant_id, superset_id) VALUES (?, ?, ?, ?, ?)`,
			routineID, userID, i+1, it.VariantID, it.SupersetID); err != nil {
			return err
		}
	}
	return nil
}

// cleanRoutineNotes returns the optional notes p trimmed (blank becomes nil),
// or a validation error over 4000 bytes.
func cleanRoutineNotes(p *string) (*string, error) {
	n := optText(p)
	if n != nil && len(*n) > 4000 {
		return nil, invalid("notes", "is at most 4000 characters")
	}
	return n, nil
}

// CreateRoutine creates a routine at the end of its group, with items or a
// copy of another routine's items, in one transaction. ctx cancels the work,
// db is the database and userID is the signed-in user. n holds the new
// routine. It returns the routine, or a validation error for a field that
// doesn't fit.
func CreateRoutine(ctx context.Context, db *sql.DB, userID int64, n NewRoutine) (RoutineDetail, error) {
	name, err := cleanName("name", n.Name)
	if err != nil {
		return RoutineDetail{}, err
	}
	notes, err := cleanRoutineNotes(n.Notes)
	if err != nil {
		return RoutineDetail{}, err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return RoutineDetail{}, err
	}
	defer tx.Rollback()
	if err := checkRoutineGroup(ctx, tx, userID, n.GroupID); err != nil {
		return RoutineDetail{}, err
	}
	items := n.Items
	if n.CopyFrom != nil {
		if ok, err := exists(ctx, tx, `SELECT 1 FROM routines WHERE id = ? AND user_id = ?`, *n.CopyFrom, userID); err != nil {
			return RoutineDetail{}, err
		} else if !ok {
			return RoutineDetail{}, invalid("copy_from", "is not one of your routines")
		}
		if items, err = readItems(ctx, tx, userID, *n.CopyFrom); err != nil {
			return RoutineDetail{}, err
		}
	}
	id, err := insertRoutine(ctx, tx, userID, name, n.GroupID, notes, items)
	if err != nil {
		return RoutineDetail{}, err
	}
	if err := tx.Commit(); err != nil {
		return RoutineDetail{}, err
	}
	return GetRoutine(ctx, db, userID, id)
}

// insertRoutine adds a routine with these items at the end of the group
// groupID (nil: No group) and returns its id. ctx cancels the work, tx is the
// caller's transaction and userID is the owner. name and notes are already
// cleaned; the items are checked by writeItems.
func insertRoutine(ctx context.Context, tx *sql.Tx, userID int64, name string, groupID *int64, notes *string, items []ItemInput) (int64, error) {
	order, err := nextRoutineOrder(ctx, tx, userID, groupID)
	if err != nil {
		return 0, err
	}
	ts := nowTS()
	res, err := tx.ExecContext(ctx,
		`INSERT INTO routines (user_id, group_id, name, sort_order, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		userID, groupID, name, order, notes, ts, ts)
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	return id, writeItems(ctx, tx, userID, id, items)
}

// UpdateRoutine renames, edits notes or moves a routine. It never changes
// updated_at, which follows the items only. ctx cancels the work, db is the
// database, userID is the signed-in user and id is the routine and p holds the
// fields to change. It returns the updated routine, or ErrNotFound when it
// isn't one of the user's.
func UpdateRoutine(ctx context.Context, db *sql.DB, userID, id int64, p RoutinePatch) (RoutineDetail, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return RoutineDetail{}, err
	}
	defer tx.Rollback()
	var cur sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT group_id FROM routines WHERE id = ? AND user_id = ?`, id, userID).Scan(&cur)
	if errors.Is(err, sql.ErrNoRows) {
		return RoutineDetail{}, ErrNotFound
	}
	if err != nil {
		return RoutineDetail{}, err
	}
	sets, args := []string{}, []any{}
	if p.Name != nil {
		name, err := cleanName("name", *p.Name)
		if err != nil {
			return RoutineDetail{}, err
		}
		sets, args = append(sets, "name = ?"), append(args, name)
	}
	if p.NotesSet {
		notes, err := cleanRoutineNotes(p.Notes)
		if err != nil {
			return RoutineDetail{}, err
		}
		sets, args = append(sets, "notes = ?"), append(args, notes)
	}
	moved := p.GroupSet && !((p.GroupID == nil && !cur.Valid) || (p.GroupID != nil && cur.Valid && *p.GroupID == cur.Int64))
	if moved {
		if err := checkRoutineGroup(ctx, tx, userID, p.GroupID); err != nil {
			return RoutineDetail{}, err
		}
		order, err := nextRoutineOrder(ctx, tx, userID, p.GroupID)
		if err != nil {
			return RoutineDetail{}, err
		}
		sets, args = append(sets, "group_id = ?", "sort_order = ?"), append(args, p.GroupID, order)
	}
	if len(sets) > 0 {
		args = append(args, id, userID)
		if _, err := tx.ExecContext(ctx, `UPDATE routines SET `+strings.Join(sets, ", ")+` WHERE id = ? AND user_id = ?`, args...); err != nil {
			return RoutineDetail{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return RoutineDetail{}, err
	}
	return GetRoutine(ctx, db, userID, id)
}

// ReplaceRoutineItems replaces a routine's items with items. updated_at
// changes only when the list actually changes. ctx cancels the work, db is the
// database, userID is the signed-in user and id is the routine. It returns the
// updated routine, or ErrNotFound when it isn't one of the user's.
func ReplaceRoutineItems(ctx context.Context, db *sql.DB, userID, id int64, items []ItemInput) (RoutineDetail, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return RoutineDetail{}, err
	}
	defer tx.Rollback()
	if ok, err := exists(ctx, tx, `SELECT 1 FROM routines WHERE id = ? AND user_id = ?`, id, userID); err != nil {
		return RoutineDetail{}, err
	} else if !ok {
		return RoutineDetail{}, ErrNotFound
	}
	cur, err := readItems(ctx, tx, userID, id)
	if err != nil {
		return RoutineDetail{}, err
	}
	if !sameItems(cur, items) {
		if err := writeItems(ctx, tx, userID, id, items); err != nil {
			return RoutineDetail{}, err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE routines SET updated_at = ? WHERE id = ?`, nowTS(), id); err != nil {
			return RoutineDetail{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return RoutineDetail{}, err
	}
	return GetRoutine(ctx, db, userID, id)
}

// DuplicateRoutine copies a routine's items and notes under the new name with
// fresh timestamps, at the end of a group: groupID (nil: No group) when
// groupSet, else the same one. ctx cancels the work, db is the database,
// userID is the signed-in user and id is the routine to copy. It returns the
// new routine, or ErrNotFound when it isn't one of the user's.
func DuplicateRoutine(ctx context.Context, db *sql.DB, userID, id int64, name string, groupSet bool, groupID *int64) (RoutineDetail, error) {
	n, err := cleanName("name", name)
	if err != nil {
		return RoutineDetail{}, err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return RoutineDetail{}, err
	}
	defer tx.Rollback()
	var cur sql.NullInt64
	var notes sql.NullString
	err = tx.QueryRowContext(ctx, `SELECT group_id, notes FROM routines WHERE id = ? AND user_id = ?`, id, userID).Scan(&cur, &notes)
	if errors.Is(err, sql.ErrNoRows) {
		return RoutineDetail{}, ErrNotFound
	}
	if err != nil {
		return RoutineDetail{}, err
	}
	group := nullInt(cur)
	if groupSet {
		if err := checkRoutineGroup(ctx, tx, userID, groupID); err != nil {
			return RoutineDetail{}, err
		}
		group = groupID
	}
	items, err := readItems(ctx, tx, userID, id)
	if err != nil {
		return RoutineDetail{}, err
	}
	newID, err := insertRoutine(ctx, tx, userID, n, group, nullStr(notes), items)
	if err != nil {
		return RoutineDetail{}, err
	}
	if err := tx.Commit(); err != nil {
		return RoutineDetail{}, err
	}
	return GetRoutine(ctx, db, userID, newID)
}

// DeleteRoutine deletes a routine and its items. Workouts keep the routine
// name they were logged under. ctx cancels the work, db is the database,
// userID is the signed-in user and id is the routine. It returns ErrNotFound
// when it isn't one of the user's.
func DeleteRoutine(ctx context.Context, db *sql.DB, userID, id int64) error {
	res, err := db.ExecContext(ctx, `DELETE FROM routines WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return err
	}
	if c, _ := res.RowsAffected(); c == 0 {
		return ErrNotFound
	}
	return nil
}

// ReorderRoutines sets the order of the routines in the group groupID (nil: No
// group); ids must list each of them once. ctx cancels the work, db is the
// database and userID is the signed-in user. It returns ErrNotFound for an
// unknown group, or a validation error for a bad list.
func ReorderRoutines(ctx context.Context, db *sql.DB, userID int64, groupID *int64, ids []int64) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if groupID != nil {
		if _, err := getRoutineGroup(ctx, tx, userID, *groupID); err != nil {
			return err
		}
	}
	if err := reorder(ctx, tx, "routines", "user_id = ? AND group_id IS ?", []any{userID, groupID}, ids); err != nil {
		return err
	}
	return tx.Commit()
}
