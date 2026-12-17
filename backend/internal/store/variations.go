package store

import (
	"context"
	"database/sql"
	"errors"
)

// Variation is a named way of doing an exercise.
type Variation struct {
	ID         int64
	ExerciseID int64
	Name       string // "Standard" when unnamed (shortcut: M7 shim, replaced by #225)
	SortOrder  int64
	Tracking   string
	Load       string
	Archived   bool
	Notes      *string
	Groups     *GroupChoice // nil: inherits the exercise's groups
}

// GroupChoice is a primary muscle group and any secondary ones.
type GroupChoice struct {
	Primary   int64
	Secondary []int64
}

// VariationPatch changes only the fields that are set.
type VariationPatch struct {
	Name      *string
	NotesSet  bool
	Notes     *string // nil with NotesSet clears
	GroupsSet bool
	Groups    *GroupChoice // nil with GroupsSet inherits the exercise's again
}

// variationNameSQL reads a variation's name (alias a, or the bare column),
// an unnamed one as "Standard", which the M7 shims treat as hidden.
// shortcut: M7 shim, replaced by #225 (names are nullable and display names
// come from the store).
func variationNameSQL(a string) string {
	if a != "" {
		a += "."
	}
	return "coalesce(" + a + "name, '" + DefaultVariation + "')"
}

// nameUnnamedVariation names an exercise's unnamed only variation "Standard"
// before another variation is added (a NULL name is refused once there are
// two). shortcut: M7 shim, replaced by #225 (the request names both).
func nameUnnamedVariation(ctx context.Context, q queryer, exerciseID int64) error {
	_, err := q.ExecContext(ctx, `UPDATE variations SET name = ? WHERE exercise_id = ? AND name IS NULL`, DefaultVariation, exerciseID)
	return err
}

var errVariationExists = conflict("variation_exists", "This exercise already has a variation with this name.")

func listVariations(ctx context.Context, q queryer, userID int64, where string, args []any) ([]Variation, error) {
	rows, err := q.QueryContext(ctx,
		`SELECT id, exercise_id, `+variationNameSQL("")+`, sort_order, tracking, load, archived, notes FROM variations WHERE user_id = ? `+where+
			` ORDER BY exercise_id, sort_order, id`, append([]any{userID}, args...)...)
	if err != nil {
		return nil, err
	}
	out := []Variation{}
	idx := map[int64]int{}
	for rows.Next() {
		var v Variation
		var notes sql.NullString
		if err := rows.Scan(&v.ID, &v.ExerciseID, &v.Name, &v.SortOrder, &v.Tracking, &v.Load, &v.Archived, &notes); err != nil {
			rows.Close()
			return nil, err
		}
		v.Notes = nullStr(notes)
		idx[v.ID] = len(out)
		out = append(out, v)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}
	groups, err := q.QueryContext(ctx,
		`SELECT m.variation_id, m.muscle_group_id,
		        m.rowid = (SELECT min(o.rowid) FROM variation_muscle_groups o WHERE o.variation_id = m.variation_id)
		   FROM variation_muscle_groups m JOIN muscle_groups g ON g.id = m.muscle_group_id
		  WHERE m.user_id = ? ORDER BY g.sort_order, g.id`, userID)
	if err != nil {
		return nil, err
	}
	defer groups.Close()
	for groups.Next() {
		var vid, g int64
		var primary bool
		if err := groups.Scan(&vid, &g, &primary); err != nil {
			return nil, err
		}
		i, ok := idx[vid]
		if !ok {
			continue
		}
		if out[i].Groups == nil {
			out[i].Groups = &GroupChoice{Secondary: []int64{}}
		}
		if primary {
			out[i].Groups.Primary = g
		} else {
			out[i].Groups.Secondary = append(out[i].Groups.Secondary, g)
		}
	}
	return out, groups.Err()
}

// GetVariation returns one of the user's variations, or ErrNotFound.
func GetVariation(ctx context.Context, q queryer, userID, id int64) (Variation, error) {
	vs, err := listVariations(ctx, q, userID, `AND id = ?`, []any{id})
	if err != nil {
		return Variation{}, err
	}
	if len(vs) == 0 {
		return Variation{}, ErrNotFound
	}
	return vs[0], nil
}

// CreateVariation adds a variation at the end of the exercise's list.
func CreateVariation(ctx context.Context, db *sql.DB, userID, exerciseID int64, name string) (Variation, error) {
	n, err := cleanName("name", name)
	if err != nil {
		return Variation{}, err
	}
	ok, err := exists(ctx, db, `SELECT 1 FROM exercises WHERE id = ? AND user_id = ?`, exerciseID, userID)
	if err != nil {
		return Variation{}, err
	}
	if !ok {
		return Variation{}, ErrNotFound
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Variation{}, err
	}
	defer tx.Rollback()
	if err := nameUnnamedVariation(ctx, tx, exerciseID); err != nil {
		return Variation{}, err
	}
	res, err := tx.ExecContext(ctx,
		`INSERT INTO variations (user_id, exercise_id, name, sort_order, tracking, load)
		 SELECT ?, ?, ?, (SELECT coalesce(max(sort_order), 0) + 1 FROM variations WHERE exercise_id = ?), f.tracking, f.load
		   FROM variations f WHERE f.exercise_id = ? ORDER BY f.sort_order, f.id LIMIT 1`,
		userID, exerciseID, n, exerciseID, exerciseID)
	if isUniqueViolation(err) {
		return Variation{}, errVariationExists
	}
	if err != nil {
		return Variation{}, err
	}
	id, _ := res.LastInsertId()
	if err := tx.Commit(); err != nil {
		return Variation{}, err
	}
	return GetVariation(ctx, db, userID, id)
}

// RenameVariation renames a variation. Logged sets are never touched.
func RenameVariation(ctx context.Context, db *sql.DB, userID, id int64, name string) (Variation, error) {
	return UpdateVariation(ctx, db, userID, id, VariationPatch{Name: &name})
}

// UpdateVariation renames a variation and sets its notes and own muscle
// groups. Logged sets are never touched.
func UpdateVariation(ctx context.Context, db *sql.DB, userID, id int64, p VariationPatch) (Variation, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Variation{}, err
	}
	defer tx.Rollback()
	cur, err := GetVariation(ctx, tx, userID, id)
	if err != nil {
		return Variation{}, err
	}
	if p.Name != nil {
		n, err := cleanName("name", *p.Name)
		if err != nil {
			return Variation{}, err
		}
		_, err = tx.ExecContext(ctx, `UPDATE variations SET name = ? WHERE id = ? AND user_id = ?`, n, id, userID)
		if isUniqueViolation(err) {
			return Variation{}, errVariationExists
		}
		if err != nil {
			return Variation{}, err
		}
	}
	if p.NotesSet {
		notes, err := cleanNotes(p.Notes)
		if err != nil {
			return Variation{}, err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE variations SET notes = ? WHERE id = ? AND user_id = ?`, notes, id, userID); err != nil {
			return Variation{}, err
		}
	}
	if p.GroupsSet {
		if err := setVariationGroups(ctx, tx, userID, cur, p.Groups); err != nil {
			return Variation{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Variation{}, err
	}
	return GetVariation(ctx, db, userID, id)
}

// setVariationGroups replaces a variation's own groups (nil inherits). A
// deprecated group may stay when the variation or its exercise already has it.
func setVariationGroups(ctx context.Context, tx *sql.Tx, userID int64, v Variation, g *GroupChoice) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM variation_muscle_groups WHERE variation_id = ? AND user_id = ?`, v.ID, userID); err != nil {
		return err
	}
	if g == nil {
		return nil
	}
	keep := map[int64]bool{}
	if v.Groups != nil {
		keep[v.Groups.Primary] = true
		for _, s := range v.Groups.Secondary {
			keep[s] = true
		}
	}
	rows, err := tx.QueryContext(ctx, `SELECT muscle_group_id FROM exercise_muscle_groups WHERE exercise_id = ?`, v.ExerciseID)
	if err != nil {
		return err
	}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		keep[id] = true
	}
	rows.Close()
	if err := checkGroups(ctx, tx, userID, g.Primary, g.Secondary, keep); err != nil {
		return err
	}
	return writeGroupRows(ctx, tx, "variation_muscle_groups", "variation_id", userID, v.ID, g.Primary, g.Secondary)
}

// SetVariationArchived archives or unarchives a variation. Always allowed.
func SetVariationArchived(ctx context.Context, db *sql.DB, userID, id int64, archived bool) (Variation, error) {
	res, err := db.ExecContext(ctx, `UPDATE variations SET archived = ? WHERE id = ? AND user_id = ?`, archived, id, userID)
	if err != nil {
		return Variation{}, err
	}
	if c, _ := res.RowsAffected(); c == 0 {
		return Variation{}, ErrNotFound
	}
	return GetVariation(ctx, db, userID, id)
}

// ReorderVariations sets an exercise's variation order.
func ReorderVariations(ctx context.Context, db *sql.DB, userID, exerciseID int64, ids []int64) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	ok, err := exists(ctx, tx, `SELECT 1 FROM exercises WHERE id = ? AND user_id = ?`, exerciseID, userID)
	if err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	if err := reorder(ctx, tx, "variations", "exercise_id = ? AND user_id = ?", []any{exerciseID, userID}, ids); err != nil {
		return err
	}
	return tx.Commit()
}

// DeleteVariation deletes a variation that has no history, isn't used by a
// routine or superset, and isn't the exercise's only one.
func DeleteVariation(ctx context.Context, db *sql.DB, userID, id int64) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	v, err := GetVariation(ctx, tx, userID, id)
	if errors.Is(err, ErrNotFound) {
		return err
	}
	if err != nil {
		return err
	}
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM variations WHERE exercise_id = ?`, v.ExerciseID).Scan(&n); err != nil {
		return err
	}
	if n <= 1 {
		return conflict("last_variation", "An exercise needs at least one variation. Rename this one instead.")
	}
	if h, err := variationHasHistory(ctx, tx, id); err != nil {
		return err
	} else if h {
		return conflict("variation_has_history", "This variation has logged sets. Archive it instead.")
	}
	used, err := exists(ctx, tx,
		`SELECT 1 FROM variants v WHERE v.variation_id = ? AND (v.superset_id IS NOT NULL
		    OR EXISTS (SELECT 1 FROM routine_items i WHERE i.variant_id = v.id))`, id)
	if err != nil {
		return err
	}
	if used {
		return conflict("variation_in_use", "A routine or superset uses this variation. Remove it there first, or archive it.")
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM variations WHERE id = ? AND user_id = ?`, id, userID); err != nil {
		return err
	}
	return tx.Commit()
}
