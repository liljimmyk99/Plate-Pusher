package store

import (
	"context"
	"database/sql"
)

// SupersetMember is one member, in order (position 1 is A).
type SupersetMember struct {
	Position int64
	Variant  Variant
}

// Superset is a reusable ordered group of two or more members.
type Superset struct {
	ID        int64
	Name      *string
	Archived  bool
	Members   []SupersetMember
	UsedBy    []RoutineRef
	CreatedAt string
}

// MemberInput is one member to keep (VariantID, one of this superset's
// variants) or to add (Spec, got or created in this superset).
type MemberInput struct {
	VariantID *int64
	Spec      *VariantSpec
}

// cleanSupersetName returns the optional name p trimmed (blank becomes nil),
// or a validation error over 80 characters.
func cleanSupersetName(p *string) (*string, error) {
	n := optText(p)
	if n != nil && len([]rune(*n)) > 80 {
		return nil, invalid("name", "is at most 80 characters")
	}
	return n, nil
}

// loadSupersets returns full supersets matching where, newest first. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner. where is a constant "AND …" clause on s (or empty) and args are its
// arguments.
func loadSupersets(ctx context.Context, q queryer, userID int64, where string, args ...any) ([]Superset, error) {
	rows, err := q.QueryContext(ctx,
		`SELECT s.id, s.name, s.archived, s.created_at FROM supersets s WHERE s.user_id = ? `+where+` ORDER BY s.id DESC`,
		append([]any{userID}, args...)...)
	if err != nil {
		return nil, err
	}
	out := []Superset{}
	idx := map[int64]int{}
	for rows.Next() {
		var s Superset
		var name sql.NullString
		if err := rows.Scan(&s.ID, &name, &s.Archived, &s.CreatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		s.Name = nullStr(name)
		s.Members = []SupersetMember{}
		s.UsedBy = []RoutineRef{}
		idx[s.ID] = len(out)
		out = append(out, s)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}

	variants, err := loadVariants(ctx, q, userID, `AND v.superset_id IS NOT NULL`)
	if err != nil {
		return nil, err
	}
	byID := map[int64]Variant{}
	for _, v := range variants {
		byID[v.ID] = v
	}
	members, err := q.QueryContext(ctx,
		`SELECT superset_id, position, variant_id FROM superset_members WHERE user_id = ? ORDER BY superset_id, position`, userID)
	if err != nil {
		return nil, err
	}
	for members.Next() {
		var sid, pos, vid int64
		if err := members.Scan(&sid, &pos, &vid); err != nil {
			members.Close()
			return nil, err
		}
		if i, ok := idx[sid]; ok {
			out[i].Members = append(out[i].Members, SupersetMember{Position: pos, Variant: byID[vid]})
		}
	}
	members.Close()
	if err := members.Err(); err != nil {
		return nil, err
	}

	used, err := q.QueryContext(ctx,
		`SELECT DISTINCT i.superset_id, r.id, r.name, r.sort_order FROM routine_items i JOIN routines r ON r.id = i.routine_id
		  WHERE i.user_id = ? AND i.superset_id IS NOT NULL ORDER BY r.sort_order, r.id`, userID)
	if err != nil {
		return nil, err
	}
	defer used.Close()
	for used.Next() {
		var sid, order int64
		var r RoutineRef
		if err := used.Scan(&sid, &r.ID, &r.Name, &order); err != nil {
			return nil, err
		}
		if i, ok := idx[sid]; ok {
			out[i].UsedBy = append(out[i].UsedBy, r)
		}
	}
	return out, used.Err()
}

// ListSupersets returns the user's supersets, newest first. ctx cancels the
// work, db is the database and userID is the signed-in user. Archived ones are
// left out unless includeArchived is true.
func ListSupersets(ctx context.Context, db *sql.DB, userID int64, includeArchived bool) ([]Superset, error) {
	where := ""
	if !includeArchived {
		where = `AND s.archived = 0`
	}
	return loadSupersets(ctx, db, userID, where)
}

// GetSuperset returns the user's superset with this id, or ErrNotFound. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner.
func GetSuperset(ctx context.Context, q queryer, userID, id int64) (Superset, error) {
	ss, err := loadSupersets(ctx, q, userID, `AND s.id = ?`, id)
	if err != nil {
		return Superset{}, err
	}
	if len(ss) == 0 {
		return Superset{}, ErrNotFound
	}
	return ss[0], nil
}

// writeMembers replaces the ordered members of the superset supersetID with
// members. ctx cancels the work, tx is the caller's transaction and userID is
// the owner. It returns 400 superset_too_small or superset_duplicate_member,
// or a validation error for a member that doesn't fit.
func writeMembers(ctx context.Context, tx *sql.Tx, userID, supersetID int64, members []MemberInput) error {
	if len(members) < 2 {
		return badRequest("superset_too_small", "A superset needs at least two members.")
	}
	ids := make([]int64, 0, len(members))
	seen := map[int64]bool{}
	for _, m := range members {
		var id int64
		switch {
		case m.VariantID != nil && m.Spec == nil:
			ok, err := exists(ctx, tx, `SELECT 1 FROM variants WHERE id = ? AND user_id = ? AND superset_id = ?`, *m.VariantID, userID, supersetID)
			if err != nil {
				return err
			}
			if !ok {
				return invalid("members", "variant_id must be one of this superset's variants")
			}
			id = *m.VariantID
		case m.Spec != nil && m.VariantID == nil:
			var err error
			if id, _, err = getOrCreateVariant(ctx, tx, userID, *m.Spec, &supersetID); err != nil {
				return err
			}
		default:
			return invalid("members", "each needs exactly one of variant_id or scheme")
		}
		if seen[id] {
			return badRequest("superset_duplicate_member", "The same variant can't be in a superset twice.")
		}
		seen[id] = true
		ids = append(ids, id)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM superset_members WHERE superset_id = ? AND user_id = ?`, supersetID, userID); err != nil {
		return err
	}
	for i, id := range ids {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO superset_members (superset_id, user_id, position, variant_id) VALUES (?, ?, ?, ?)`,
			supersetID, userID, i+1, id); err != nil {
			return err
		}
	}
	_, err := tx.ExecContext(ctx, `UPDATE supersets SET updated_at = ? WHERE id = ?`, nowTS(), supersetID)
	return err
}

// CreateSuperset creates a superset and its member variants in one
// transaction. ctx cancels the work, db is the database and userID is the
// signed-in user. name is optional and members, in order, each need a scheme.
// It returns the superset, or 400 superset_too_small or
// superset_duplicate_member.
func CreateSuperset(ctx context.Context, db *sql.DB, userID int64, name *string, members []MemberInput) (Superset, error) {
	n, err := cleanSupersetName(name)
	if err != nil {
		return Superset{}, err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Superset{}, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO supersets (user_id, name) VALUES (?, ?)`, userID, n)
	if err != nil {
		return Superset{}, err
	}
	id, _ := res.LastInsertId()
	for _, m := range members {
		if m.VariantID != nil {
			return Superset{}, invalid("members", "a new superset's members need a scheme")
		}
	}
	if err := writeMembers(ctx, tx, userID, id, members); err != nil {
		return Superset{}, err
	}
	if err := tx.Commit(); err != nil {
		return Superset{}, err
	}
	return GetSuperset(ctx, db, userID, id)
}

// ReplaceSupersetMembers sets a superset's ordered members to members.
// Variants of removed members are kept. ctx cancels the work, db is the
// database, userID is the signed-in user and id is the superset. It returns
// the updated superset, ErrNotFound when it isn't one of the user's, or 400
// superset_too_small or superset_duplicate_member.
func ReplaceSupersetMembers(ctx context.Context, db *sql.DB, userID, id int64, members []MemberInput) (Superset, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Superset{}, err
	}
	defer tx.Rollback()
	ok, err := exists(ctx, tx, `SELECT 1 FROM supersets WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return Superset{}, err
	}
	if !ok {
		return Superset{}, ErrNotFound
	}
	if err := writeMembers(ctx, tx, userID, id, members); err != nil {
		return Superset{}, err
	}
	if err := tx.Commit(); err != nil {
		return Superset{}, err
	}
	return GetSuperset(ctx, db, userID, id)
}

// RenameSuperset sets a superset's name, or clears it when name is nil or
// blank. ctx cancels the work, db is the database, userID is the signed-in
// user and id is the superset. It returns the updated superset, or ErrNotFound
// when it isn't one of the user's.
func RenameSuperset(ctx context.Context, db *sql.DB, userID, id int64, name *string) (Superset, error) {
	n, err := cleanSupersetName(name)
	if err != nil {
		return Superset{}, err
	}
	return updateSuperset(ctx, db, userID, id, `name = ?`, n)
}

// SetSupersetArchived archives a superset, or unarchives it when archived is
// false. Always allowed. ctx cancels the work, db is the database, userID is
// the signed-in user and id is the superset. It returns the updated superset,
// or ErrNotFound when it isn't one of the user's.
func SetSupersetArchived(ctx context.Context, db *sql.DB, userID, id int64, archived bool) (Superset, error) {
	return updateSuperset(ctx, db, userID, id, `archived = ?`, archived)
}

// updateSuperset updates one column of a superset: set is a constant "column =
// ?" clause and arg its value. ctx cancels the work, db is the database,
// userID is the signed-in user and id is the superset. It returns the updated
// superset, or ErrNotFound when it isn't one of the user's.
func updateSuperset(ctx context.Context, db *sql.DB, userID, id int64, set string, arg any) (Superset, error) {
	res, err := db.ExecContext(ctx, `UPDATE supersets SET `+set+`, updated_at = ? WHERE id = ? AND user_id = ?`, arg, nowTS(), id, userID)
	if err != nil {
		return Superset{}, err
	}
	if c, _ := res.RowsAffected(); c == 0 {
		return Superset{}, ErrNotFound
	}
	return GetSuperset(ctx, db, userID, id)
}

// DeleteSuperset deletes a superset no routine uses and with no history, with
// its member variants. ctx cancels the work, db is the database, userID is the
// signed-in user and id is the superset. It returns ErrNotFound when it isn't
// one of the user's, 409 superset_has_history or 409 superset_in_use.
func DeleteSuperset(ctx context.Context, db *sql.DB, userID, id int64) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	ok, err := exists(ctx, tx, `SELECT 1 FROM supersets WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	if h, err := supersetHasHistory(ctx, tx, id); err != nil {
		return err
	} else if h {
		return conflict("superset_has_history", "This superset has logged sets. Archive it instead.")
	}
	if used, err := exists(ctx, tx, `SELECT 1 FROM routine_items WHERE superset_id = ?`, id); err != nil {
		return err
	} else if used {
		return conflict("superset_in_use", "A routine uses this superset. Remove it there first, or archive it.")
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM supersets WHERE id = ? AND user_id = ?`, id, userID); err != nil {
		return err
	}
	return tx.Commit()
}
