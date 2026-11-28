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
	Name       string
	SortOrder  int64
	Archived   bool
}

var errVariationExists = conflict("variation_exists", "This exercise already has a variation with this name.")

func listVariations(ctx context.Context, q queryer, userID int64, where string, args []any) ([]Variation, error) {
	rows, err := q.QueryContext(ctx,
		`SELECT id, exercise_id, name, sort_order, archived FROM variations WHERE user_id = ? `+where+
			` ORDER BY exercise_id, sort_order, id`, append([]any{userID}, args...)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Variation{}
	for rows.Next() {
		var v Variation
		if err := rows.Scan(&v.ID, &v.ExerciseID, &v.Name, &v.SortOrder, &v.Archived); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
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
	res, err := db.ExecContext(ctx,
		`INSERT INTO variations (user_id, exercise_id, name, sort_order)
		 VALUES (?, ?, ?, (SELECT coalesce(max(sort_order), 0) + 1 FROM variations WHERE exercise_id = ?))`,
		userID, exerciseID, n, exerciseID)
	if isUniqueViolation(err) {
		return Variation{}, errVariationExists
	}
	if err != nil {
		return Variation{}, err
	}
	id, _ := res.LastInsertId()
	return GetVariation(ctx, db, userID, id)
}

// RenameVariation renames a variation. Logged sets are never touched.
func RenameVariation(ctx context.Context, db *sql.DB, userID, id int64, name string) (Variation, error) {
	n, err := cleanName("name", name)
	if err != nil {
		return Variation{}, err
	}
	res, err := db.ExecContext(ctx, `UPDATE variations SET name = ? WHERE id = ? AND user_id = ?`, n, id, userID)
	if isUniqueViolation(err) {
		return Variation{}, errVariationExists
	}
	if err != nil {
		return Variation{}, err
	}
	if c, _ := res.RowsAffected(); c == 0 {
		return Variation{}, ErrNotFound
	}
	return GetVariation(ctx, db, userID, id)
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
