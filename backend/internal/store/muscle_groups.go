package store

import (
	"context"
	"database/sql"
	"errors"
)

// SeedMuscleGroups are created for every new account (root AGENTS.md §4).
var SeedMuscleGroups = []string{"Legs", "Chest", "Back", "Shoulders", "Arms", "Cardio"}

// MuscleGroup is a user's muscle group with how many exercises use it.
type MuscleGroup struct {
	ID            int64
	Name          string
	SortOrder     int64
	Deprecated    bool
	ExerciseCount int64
}

// seedMuscleGroups gives a new user the groups in SeedMuscleGroups, in that
// order. ctx cancels the work, tx is the caller's transaction and userID is
// the owner. It returns the first error.
func seedMuscleGroups(ctx context.Context, tx *sql.Tx, userID int64) error {
	for i, name := range SeedMuscleGroups {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO muscle_groups (user_id, name, sort_order) VALUES (?, ?, ?)`, userID, name, i+1); err != nil {
			return err
		}
	}
	return nil
}

const muscleGroupSelect = `SELECT g.id, g.name, g.sort_order, g.deprecated,
       (SELECT count(*) FROM exercises e WHERE e.user_id = g.user_id AND (
            EXISTS (SELECT 1 FROM exercise_muscle_groups m WHERE m.exercise_id = e.id AND m.muscle_group_id = g.id)
         OR EXISTS (SELECT 1 FROM variation_muscle_groups vm JOIN variations va ON va.id = vm.variation_id
                     WHERE va.exercise_id = e.id AND vm.muscle_group_id = g.id)))
  FROM muscle_groups g`

// scanMuscleGroup returns the group read from sc, a row of muscleGroupSelect.
func scanMuscleGroup(sc interface{ Scan(...any) error }) (MuscleGroup, error) {
	var g MuscleGroup
	err := sc.Scan(&g.ID, &g.Name, &g.SortOrder, &g.Deprecated, &g.ExerciseCount)
	return g, err
}

// ListMuscleGroups returns the user's groups in order. ctx cancels the work,
// db is the database and userID is the signed-in user. Deprecated groups are
// left out unless includeDeprecated is true.
func ListMuscleGroups(ctx context.Context, db *sql.DB, userID int64, includeDeprecated bool) ([]MuscleGroup, error) {
	q := muscleGroupSelect + ` WHERE g.user_id = ?`
	if !includeDeprecated {
		q += ` AND g.deprecated = 0`
	}
	rows, err := db.QueryContext(ctx, q+` ORDER BY g.sort_order, g.id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MuscleGroup{}
	for rows.Next() {
		g, err := scanMuscleGroup(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

// GetMuscleGroup returns the user's group with this id, or ErrNotFound. ctx
// cancels the query, db is the database or a transaction, and userID is the
// owner.
func GetMuscleGroup(ctx context.Context, db queryer, userID, id int64) (MuscleGroup, error) {
	g, err := scanMuscleGroup(db.QueryRowContext(ctx, muscleGroupSelect+` WHERE g.id = ? AND g.user_id = ?`, id, userID))
	if errors.Is(err, sql.ErrNoRows) {
		return MuscleGroup{}, ErrNotFound
	}
	return g, err
}

var errMuscleGroupExists = conflict("muscle_group_exists", "A muscle group with this name already exists.")

// CreateMuscleGroup adds a group at the end of the order. ctx cancels the
// work, db is the database and userID is the signed-in user. It returns the
// new group, or 409 muscle_group_exists when name is taken.
func CreateMuscleGroup(ctx context.Context, db *sql.DB, userID int64, name string) (MuscleGroup, error) {
	n, err := cleanName("name", name)
	if err != nil {
		return MuscleGroup{}, err
	}
	res, err := db.ExecContext(ctx,
		`INSERT INTO muscle_groups (user_id, name, sort_order)
		 VALUES (?, ?, (SELECT coalesce(max(sort_order), 0) + 1 FROM muscle_groups WHERE user_id = ?))`, userID, n, userID)
	if isUniqueViolation(err) {
		return MuscleGroup{}, errMuscleGroupExists
	}
	if err != nil {
		return MuscleGroup{}, err
	}
	id, _ := res.LastInsertId()
	return GetMuscleGroup(ctx, db, userID, id)
}

// RenameMuscleGroup renames one of the user's groups to name. ctx cancels the
// work, db is the database, userID is the signed-in user and id is the group.
// It returns the updated group, ErrNotFound when it isn't one of the user's,
// or 409 muscle_group_exists.
func RenameMuscleGroup(ctx context.Context, db *sql.DB, userID, id int64, name string) (MuscleGroup, error) {
	n, err := cleanName("name", name)
	if err != nil {
		return MuscleGroup{}, err
	}
	res, err := db.ExecContext(ctx, `UPDATE muscle_groups SET name = ? WHERE id = ? AND user_id = ?`, n, id, userID)
	if isUniqueViolation(err) {
		return MuscleGroup{}, errMuscleGroupExists
	}
	if err != nil {
		return MuscleGroup{}, err
	}
	if c, _ := res.RowsAffected(); c == 0 {
		return MuscleGroup{}, ErrNotFound
	}
	return GetMuscleGroup(ctx, db, userID, id)
}

// SetMuscleGroupDeprecated deprecates a group, or restores it when deprecated
// is false. It never touches exercises or logged sets. ctx cancels the work,
// db is the database, userID is the signed-in user and id is the group. It
// returns the updated group, or ErrNotFound when it isn't one of the user's.
func SetMuscleGroupDeprecated(ctx context.Context, db *sql.DB, userID, id int64, deprecated bool) (MuscleGroup, error) {
	res, err := db.ExecContext(ctx, `UPDATE muscle_groups SET deprecated = ? WHERE id = ? AND user_id = ?`, deprecated, id, userID)
	if err != nil {
		return MuscleGroup{}, err
	}
	if c, _ := res.RowsAffected(); c == 0 {
		return MuscleGroup{}, ErrNotFound
	}
	return GetMuscleGroup(ctx, db, userID, id)
}

// DeleteMuscleGroup deletes an unused group; one in use is 409
// muscle_group_in_use. ctx cancels the work, db is the database, userID is the
// signed-in user and id is the group. It returns ErrNotFound when it isn't one
// of the user's.
func DeleteMuscleGroup(ctx context.Context, db *sql.DB, userID, id int64) error {
	g, err := GetMuscleGroup(ctx, db, userID, id)
	if err != nil {
		return err
	}
	if g.ExerciseCount > 0 {
		return conflict("muscle_group_in_use", "This muscle group is used by exercises. Deprecate it instead.")
	}
	_, err = db.ExecContext(ctx, `DELETE FROM muscle_groups WHERE id = ? AND user_id = ?`, id, userID)
	if isFKViolation(err) {
		return conflict("muscle_group_in_use", "This muscle group is used by exercises. Deprecate it instead.")
	}
	return err
}

// ReorderMuscleGroups sets the order; ids must list every group once. ctx
// cancels the work, db is the database and userID is the signed-in user. It
// returns a validation error when ids doesn't.
func ReorderMuscleGroups(ctx context.Context, db *sql.DB, userID int64, ids []int64) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := reorder(ctx, tx, "muscle_groups", "user_id = ?", []any{userID}, ids); err != nil {
		return err
	}
	return tx.Commit()
}
