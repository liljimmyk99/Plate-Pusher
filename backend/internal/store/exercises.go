package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// Tracking and load values match the exercises CHECK constraints.
const (
	TrackingWeightReps = "weight_reps"
	TrackingDuration   = "duration"
	LoadWeighted       = "weighted"
	LoadBodyweight     = "bodyweight"
	LoadAssisted       = "assisted"
)

// Exercise is a library exercise (a group title for its variations) with
// its muscle groups, all equal.
type Exercise struct {
	ID           int64
	Name         string
	Archived     bool
	GroupIDs     []int64 // in muscle-group order
	Variations   []Variation
	VariantCount int64
	LastDone     *string // YYYY-MM-DD of the last finished workout with a logged set
	CreatedAt    string
}

// ExerciseFilter narrows ListExercises.
type ExerciseFilter struct {
	GroupID         *int64 // one of the effective groups of one of its variations
	IncludeArchived bool
	Query           string // case-insensitive substring of the name
}

// NewExercise is what CreateExercise needs: the exercise and its first
// variation's fields.
type NewExercise struct {
	Name          string
	GroupIDs      []int64
	Tracking      string // default weight_reps
	Load          string // default weighted
	Notes         *string
	ExtraGroupIDs []int64
	// FirstVariationName names the first variation; empty leaves it unnamed
	// (an import or share that brings its own name).
	FirstVariationName string
	// KeepGroups lets a deprecated group be used (a share import matched one).
	KeepGroups map[int64]bool
}

// ExercisePatch changes only the fields that are set.
type ExercisePatch struct {
	Name     *string
	GroupIDs *[]int64 // replaces them when set
}

var errExerciseExists = conflict("exercise_exists", "An exercise with this name already exists.")

// validTracking reports whether t is a known tracking type.
func validTracking(t string) bool { return t == TrackingWeightReps || t == TrackingDuration }

// validLoad reports whether l is a known load type.
func validLoad(l string) bool {
	return l == LoadWeighted || l == LoadBodyweight || l == LoadAssisted
}

// loadExercises returns full Exercise values, by name, for the user's
// exercises matching where, with a fixed number of queries, never one per
// exercise. ctx cancels the query, q is the database or a transaction, and
// userID is the owner. where is a constant "AND …" clause on e (or empty) and
// args are its arguments.
func loadExercises(ctx context.Context, q queryer, userID int64, where string, args ...any) ([]Exercise, error) {
	rows, err := q.QueryContext(ctx,
		`SELECT e.id, e.name, e.archived, e.created_at,
		        (SELECT max(w.date) FROM variants v JOIN logged_sets s ON s.variant_id = v.id
		           JOIN workout_entries we ON we.id = s.entry_id JOIN workouts w ON w.id = we.workout_id
		          WHERE v.exercise_id = e.id AND w.finished_at IS NOT NULL)
		   FROM exercises e
		  WHERE e.user_id = ? `+where+` ORDER BY e.name COLLATE NOCASE, e.id`,
		append([]any{userID}, args...)...)
	if err != nil {
		return nil, err
	}
	out := []Exercise{}
	idx := map[int64]int{}
	for rows.Next() {
		var e Exercise
		var last sql.NullString
		if err := rows.Scan(&e.ID, &e.Name, &e.Archived, &e.CreatedAt, &last); err != nil {
			rows.Close()
			return nil, err
		}
		e.LastDone = nullStr(last)
		e.GroupIDs = []int64{}
		e.Variations = []Variation{}
		idx[e.ID] = len(out)
		out = append(out, e)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}

	groups, err := q.QueryContext(ctx,
		`SELECT m.exercise_id, m.muscle_group_id
		   FROM exercise_muscle_groups m JOIN muscle_groups g ON g.id = m.muscle_group_id
		  WHERE m.user_id = ? ORDER BY g.sort_order, g.id`, userID)
	if err != nil {
		return nil, err
	}
	for groups.Next() {
		var ex, g int64
		if err := groups.Scan(&ex, &g); err != nil {
			groups.Close()
			return nil, err
		}
		if i, ok := idx[ex]; ok {
			out[i].GroupIDs = append(out[i].GroupIDs, g)
		}
	}
	groups.Close()
	if err := groups.Err(); err != nil {
		return nil, err
	}

	vs, err := listVariations(ctx, q, userID, "", nil)
	if err != nil {
		return nil, err
	}
	for _, v := range vs {
		if i, ok := idx[v.ExerciseID]; ok {
			out[i].Variations = append(out[i].Variations, v)
		}
	}

	counts, err := q.QueryContext(ctx, `SELECT exercise_id, count(*) FROM variants WHERE user_id = ? GROUP BY exercise_id`, userID)
	if err != nil {
		return nil, err
	}
	defer counts.Close()
	for counts.Next() {
		var ex, n int64
		if err := counts.Scan(&ex, &n); err != nil {
			return nil, err
		}
		if i, ok := idx[ex]; ok {
			out[i].VariantCount = n
		}
	}
	return out, counts.Err()
}

// ListExercises returns the user's exercises that pass the filter f, sorted by
// name. ctx cancels the work, db is the database and userID is the signed-in
// user.
func ListExercises(ctx context.Context, db *sql.DB, userID int64, f ExerciseFilter) ([]Exercise, error) {
	var where []string
	var args []any
	if !f.IncludeArchived {
		where = append(where, `e.archived = 0`)
	}
	if f.GroupID != nil {
		where = append(where, `EXISTS (SELECT 1 FROM variation_effective_muscle_groups m JOIN variations va ON va.id = m.variation_id
		               WHERE va.exercise_id = e.id AND m.muscle_group_id = ?)`)
		args = append(args, *f.GroupID)
	}
	if q := strings.TrimSpace(f.Query); q != "" {
		where = append(where, `instr(lower(e.name), lower(?)) > 0`)
		args = append(args, q)
	}
	clause := ""
	if len(where) > 0 {
		clause = "AND " + strings.Join(where, " AND ")
	}
	return loadExercises(ctx, db, userID, clause, args...)
}

// GetExercise returns the user's exercise with this id, or ErrNotFound. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner.
func GetExercise(ctx context.Context, q queryer, userID, id int64) (Exercise, error) {
	es, err := loadExercises(ctx, q, userID, `AND e.id = ?`, id)
	if err != nil {
		return Exercise{}, err
	}
	if len(es) == 0 {
		return Exercise{}, ErrNotFound
	}
	return es[0], nil
}

var errGroupsRequired = badRequest("muscle_groups_required", "Choose at least one muscle group.")

// checkGroups validates muscle group ids for field: the user's own, no
// repeats. Deprecated groups may stay where they already are (keep) but can't
// be newly chosen. ctx cancels the query, q is the database or a transaction,
// and userID is the owner. It returns nil, or a validation error on field.
func checkGroups(ctx context.Context, q queryer, userID int64, field string, ids []int64, keep map[int64]bool) error {
	seen := map[int64]bool{}
	for _, g := range ids {
		if seen[g] {
			return invalid(field, "must not repeat a group")
		}
		seen[g] = true
		var deprecated bool
		err := q.QueryRowContext(ctx, `SELECT deprecated FROM muscle_groups WHERE id = ? AND user_id = ?`, g, userID).Scan(&deprecated)
		if errors.Is(err, sql.ErrNoRows) {
			return invalid(field, "is not one of your muscle groups")
		}
		if err != nil {
			return err
		}
		if deprecated && !keep[g] {
			return invalid(field, "is deprecated")
		}
	}
	return nil
}

// writeGroups replaces the muscle groups of exerciseID with ids, already
// checked. ctx cancels the work, tx is the caller's transaction and userID is
// the owner. It returns the first error.
func writeGroups(ctx context.Context, tx *sql.Tx, userID, exerciseID int64, ids []int64) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM exercise_muscle_groups WHERE exercise_id = ? AND user_id = ?`, exerciseID, userID); err != nil {
		return err
	}
	for _, g := range ids {
		if _, err := tx.ExecContext(ctx, `INSERT INTO exercise_muscle_groups (exercise_id, muscle_group_id, user_id) VALUES (?, ?, ?)`,
			exerciseID, g, userID); err != nil {
			return err
		}
	}
	return nil
}

// writeExtras replaces the extra muscle groups of variationID with ids,
// skipping any its exercise already has (extras add, never remove). ctx
// cancels the work, tx is the caller's transaction and userID is the owner. It
// returns the first error.
func writeExtras(ctx context.Context, tx *sql.Tx, userID, variationID int64, ids []int64) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM variation_muscle_groups WHERE variation_id = ? AND user_id = ?`, variationID, userID); err != nil {
		return err
	}
	for _, g := range ids {
		if _, err := tx.ExecContext(ctx,
			`INSERT OR IGNORE INTO variation_muscle_groups (variation_id, muscle_group_id, user_id)
			 SELECT va.id, ?, ? FROM variations va WHERE va.id = ? AND va.user_id = ?
			    AND NOT EXISTS (SELECT 1 FROM exercise_muscle_groups em WHERE em.exercise_id = va.exercise_id AND em.muscle_group_id = ?)`,
			g, userID, variationID, userID, g); err != nil {
			return err
		}
	}
	return nil
}

// cleanNotes returns the optional notes p trimmed (blank becomes nil), or a
// validation error when they are over 4000 bytes.
func cleanNotes(p *string) (*string, error) {
	n := optText(p)
	if n != nil && len(*n) > 4000 {
		return nil, invalid("notes", "is at most 4000 characters")
	}
	return n, nil
}

// CreateExercise adds an exercise, its muscle groups and its first (unnamed)
// variation in one transaction. ctx cancels the work, db is the database and
// userID is the signed-in user. n holds the new exercise's fields. It returns
// the exercise, or 409 exercise_exists when the name is taken.
func CreateExercise(ctx context.Context, db *sql.DB, userID int64, n NewExercise) (Exercise, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Exercise{}, err
	}
	defer tx.Rollback()
	id, err := createExerciseTx(ctx, tx, userID, n)
	if err != nil {
		return Exercise{}, err
	}
	if err := tx.Commit(); err != nil {
		return Exercise{}, err
	}
	return GetExercise(ctx, db, userID, id)
}

// variationFields returns a variation's tracking and load with the defaults
// (weight_reps, weighted) filled in, or a validation error for an unknown
// value.
func variationFields(tracking, load string) (string, string, error) {
	if tracking == "" {
		tracking = TrackingWeightReps
	}
	if load == "" {
		load = LoadWeighted
	}
	if !validTracking(tracking) {
		return "", "", invalid("tracking", "must be weight_reps or duration")
	}
	if !validLoad(load) {
		return "", "", invalid("load", "must be weighted, bodyweight or assisted")
	}
	return tracking, load, nil
}

// createExerciseTx is CreateExercise inside the caller's transaction,
// returning the new id. ctx cancels the work, tx is the caller's transaction
// and userID is the owner. n holds the new exercise's fields.
func createExerciseTx(ctx context.Context, tx *sql.Tx, userID int64, n NewExercise) (int64, error) {
	name, err := cleanName("name", n.Name)
	if err != nil {
		return 0, err
	}
	tracking, load, err := variationFields(n.Tracking, n.Load)
	if err != nil {
		return 0, err
	}
	var vname *string
	if strings.TrimSpace(n.FirstVariationName) != "" {
		v, err := cleanName("first_variation_name", n.FirstVariationName)
		if err != nil {
			return 0, err
		}
		vname = &v
	}
	notes, err := cleanNotes(n.Notes)
	if err != nil {
		return 0, err
	}
	if len(n.GroupIDs) == 0 {
		return 0, errGroupsRequired
	}
	if err := checkGroups(ctx, tx, userID, "muscle_group_ids", n.GroupIDs, n.KeepGroups); err != nil {
		return 0, err
	}
	if err := checkGroups(ctx, tx, userID, "extra_muscle_group_ids", n.ExtraGroupIDs, n.KeepGroups); err != nil {
		return 0, err
	}
	res, err := tx.ExecContext(ctx,
		`INSERT INTO exercises (user_id, name) VALUES (?, ?)`, userID, name)
	if isUniqueViolation(err) {
		return 0, errExerciseExists
	}
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	if err := writeGroups(ctx, tx, userID, id, n.GroupIDs); err != nil {
		return 0, err
	}
	res, err = tx.ExecContext(ctx,
		`INSERT INTO variations (user_id, exercise_id, name, sort_order, tracking, load, notes) VALUES (?, ?, ?, 1, ?, ?, ?)`,
		userID, id, vname, tracking, load, notes)
	if err != nil {
		return 0, err
	}
	vid, _ := res.LastInsertId()
	return id, writeExtras(ctx, tx, userID, vid, n.ExtraGroupIDs)
}

// UpdateExercise renames an exercise or replaces its muscle groups. It never
// touches variations, variants or logged sets. ctx cancels the work, db is the
// database, userID is the signed-in user and id is the exercise; p holds the
// fields to change. It returns the updated exercise, or ErrNotFound when it
// isn't one of the user's.
func UpdateExercise(ctx context.Context, db *sql.DB, userID, id int64, p ExercisePatch) (Exercise, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Exercise{}, err
	}
	defer tx.Rollback()
	cur, err := GetExercise(ctx, tx, userID, id)
	if err != nil {
		return Exercise{}, err
	}
	if p.Name != nil {
		name, err := cleanName("name", *p.Name)
		if err != nil {
			return Exercise{}, err
		}
		_, err = tx.ExecContext(ctx, `UPDATE exercises SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?`, name, nowTS(), id, userID)
		if isUniqueViolation(err) {
			return Exercise{}, errExerciseExists
		}
		if err != nil {
			return Exercise{}, err
		}
	}
	if p.GroupIDs != nil {
		if len(*p.GroupIDs) == 0 {
			return Exercise{}, errGroupsRequired
		}
		keep := map[int64]bool{}
		for _, g := range cur.GroupIDs {
			keep[g] = true
		}
		if err := checkGroups(ctx, tx, userID, "muscle_group_ids", *p.GroupIDs, keep); err != nil {
			return Exercise{}, err
		}
		if err := writeGroups(ctx, tx, userID, id, *p.GroupIDs); err != nil {
			return Exercise{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Exercise{}, err
	}
	return GetExercise(ctx, db, userID, id)
}

// SetExerciseArchived archives an exercise, or unarchives it when archived is
// false. Always allowed. ctx cancels the work, db is the database, userID is
// the signed-in user and id is the exercise. It returns the updated exercise,
// or ErrNotFound when it isn't one of the user's.
func SetExerciseArchived(ctx context.Context, db *sql.DB, userID, id int64, archived bool) (Exercise, error) {
	res, err := db.ExecContext(ctx, `UPDATE exercises SET archived = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
		archived, nowTS(), id, userID)
	if err != nil {
		return Exercise{}, err
	}
	if c, _ := res.RowsAffected(); c == 0 {
		return Exercise{}, ErrNotFound
	}
	return GetExercise(ctx, db, userID, id)
}

// DeleteExercise deletes an exercise with no history that no routine or
// superset uses, with its variations and variants. ctx cancels the work, db is
// the database, userID is the signed-in user and id is the exercise. It
// returns ErrNotFound when it isn't one of the user's, 409
// exercise_has_history or 409 exercise_in_use.
func DeleteExercise(ctx context.Context, db *sql.DB, userID, id int64) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := GetExercise(ctx, tx, userID, id); err != nil {
		return err
	}
	if h, err := exerciseHasHistory(ctx, tx, id); err != nil {
		return err
	} else if h {
		return conflict("exercise_has_history", "This exercise has logged sets. Archive it instead.")
	}
	used, err := exists(ctx, tx,
		`SELECT 1 FROM variants v WHERE v.exercise_id = ? AND (v.superset_id IS NOT NULL
		    OR EXISTS (SELECT 1 FROM routine_items i WHERE i.variant_id = v.id))`, id)
	if err != nil {
		return err
	}
	if used {
		return conflict("exercise_in_use", "A routine or superset uses this exercise. Remove it there first, or archive it.")
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM exercises WHERE id = ? AND user_id = ?`, id, userID); err != nil {
		return err
	}
	return tx.Commit()
}

// ExercisePage is what the exercise page shows (use case 16).
type ExercisePage struct {
	Exercise       Exercise
	Variants       []Variant
	Supersets      []Superset
	Overview       ExerciseOverview
	VariationStats map[int64]*VariationStats // by variation id; missing when never done
	VariantStats   []VariantStats
}

// GetExercisePage loads an exercise, all its variants (archived included), the
// supersets it is in and its stats, in a fixed number of queries. today
// (YYYY-MM-DD) is the client's local date. ctx cancels the work, db is the
// database, userID is the signed-in user and id is the exercise. It returns
// ErrNotFound when it isn't one of the user's.
func GetExercisePage(ctx context.Context, db *sql.DB, userID, id int64, today string) (ExercisePage, error) {
	if err := validDate("today", today); err != nil {
		return ExercisePage{}, err
	}
	e, err := GetExercise(ctx, db, userID, id)
	if err != nil {
		return ExercisePage{}, err
	}
	vs, err := loadVariants(ctx, db, userID, `AND v.exercise_id = ?`, id)
	if err != nil {
		return ExercisePage{}, err
	}
	ss, err := loadSupersets(ctx, db, userID,
		`AND EXISTS (SELECT 1 FROM superset_members m JOIN variants v ON v.id = m.variant_id WHERE m.superset_id = s.id AND v.exercise_id = ?)`, id)
	if err != nil {
		return ExercisePage{}, err
	}
	ov, byVar, stats, err := exerciseOverview(ctx, db, userID, id, today)
	if err != nil {
		return ExercisePage{}, err
	}
	return ExercisePage{Exercise: e, Variants: vs, Supersets: ss, Overview: ov, VariationStats: byVar, VariantStats: stats}, nil
}
