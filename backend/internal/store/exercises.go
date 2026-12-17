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
	DefaultVariation   = "Standard"
)

// Exercise is a library exercise with its muscle groups and variations.
type Exercise struct {
	ID                int64
	Name              string
	Tracking          string
	Load              string
	Notes             *string
	Archived          bool
	PrimaryGroupID    int64
	SecondaryGroupIDs []int64
	Variations        []Variation
	VariantCount      int64
	LastDone          *string // YYYY-MM-DD of the last finished workout with a logged set
	CreatedAt         string
}

// ExerciseFilter narrows ListExercises.
type ExerciseFilter struct {
	GroupID         *int64 // primary or secondary, of the exercise or one of its variations
	IncludeArchived bool
	Query           string // case-insensitive substring of the name
}

// NewExercise is what CreateExercise needs.
type NewExercise struct {
	Name               string
	PrimaryGroupID     int64
	SecondaryGroupIDs  []int64
	Tracking           string // default weight_reps
	Load               string // default weighted
	Notes              *string
	FirstVariationName string // default "Standard"
	// KeepGroups lets a deprecated group be used (a share import matched one).
	KeepGroups map[int64]bool
}

// ExercisePatch changes only the fields that are set.
type ExercisePatch struct {
	Name              *string
	PrimaryGroupID    *int64
	SecondaryGroupIDs *[]int64 // replaces them when set (needs PrimaryGroupID or uses the current one)
	Tracking          *string
	Load              *string
	NotesSet          bool
	Notes             *string // nil with NotesSet clears
}

var errExerciseExists = conflict("exercise_exists", "An exercise with this name already exists.")

func validTracking(t string) bool { return t == TrackingWeightReps || t == TrackingDuration }
func validLoad(l string) bool {
	return l == LoadWeighted || l == LoadBodyweight || l == LoadAssisted
}

// firstVariationSQL is the id of exercise e's first variation, whose
// tracking, load and notes the store's Exercise still reports.
// shortcut: M7 shim, replaced by #225 (callers read them per variation).
const firstVariationSQL = `(SELECT id FROM variations WHERE exercise_id = e.id ORDER BY sort_order, id LIMIT 1)`

// loadExercises fills full Exercise values for the given ids (nil means the
// filter decides) with a fixed number of queries, never one per exercise.
func loadExercises(ctx context.Context, q queryer, userID int64, where string, args ...any) ([]Exercise, error) {
	rows, err := q.QueryContext(ctx,
		`SELECT e.id, e.name, f.tracking, f.load, f.notes, e.archived, e.created_at,
		        (SELECT max(w.date) FROM variants v JOIN logged_sets s ON s.variant_id = v.id
		           JOIN workout_entries we ON we.id = s.entry_id JOIN workouts w ON w.id = we.workout_id
		          WHERE v.exercise_id = e.id AND w.finished_at IS NOT NULL)
		   FROM exercises e JOIN variations f ON f.id = `+firstVariationSQL+`
		  WHERE e.user_id = ? `+where+` ORDER BY e.name COLLATE NOCASE, e.id`,
		append([]any{userID}, args...)...)
	if err != nil {
		return nil, err
	}
	out := []Exercise{}
	idx := map[int64]int{}
	for rows.Next() {
		var e Exercise
		var notes, last sql.NullString
		if err := rows.Scan(&e.ID, &e.Name, &e.Tracking, &e.Load, &notes, &e.Archived, &e.CreatedAt, &last); err != nil {
			rows.Close()
			return nil, err
		}
		e.Notes, e.LastDone = nullStr(notes), nullStr(last)
		e.SecondaryGroupIDs = []int64{}
		e.Variations = []Variation{}
		idx[e.ID] = len(out)
		out = append(out, e)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}

	groups, err := q.QueryContext(ctx,
		`SELECT m.exercise_id, m.muscle_group_id, `+firstGroupSQL+`
		   FROM exercise_muscle_groups m JOIN muscle_groups g ON g.id = m.muscle_group_id
		  WHERE m.user_id = ? ORDER BY g.sort_order, g.id`, userID)
	if err != nil {
		return nil, err
	}
	for groups.Next() {
		var ex, g int64
		var primary bool
		if err := groups.Scan(&ex, &g, &primary); err != nil {
			groups.Close()
			return nil, err
		}
		if i, ok := idx[ex]; ok {
			if primary {
				out[i].PrimaryGroupID = g
			} else {
				out[i].SecondaryGroupIDs = append(out[i].SecondaryGroupIDs, g)
			}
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

// ListExercises returns the user's exercises sorted by name.
func ListExercises(ctx context.Context, db *sql.DB, userID int64, f ExerciseFilter) ([]Exercise, error) {
	var where []string
	var args []any
	if !f.IncludeArchived {
		where = append(where, `e.archived = 0`)
	}
	if f.GroupID != nil {
		where = append(where, `(EXISTS (SELECT 1 FROM exercise_muscle_groups m WHERE m.exercise_id = e.id AND m.muscle_group_id = ?)
		   OR EXISTS (SELECT 1 FROM variation_muscle_groups vm JOIN variations va ON va.id = vm.variation_id
		               WHERE va.exercise_id = e.id AND vm.muscle_group_id = ?))`)
		args = append(args, *f.GroupID, *f.GroupID)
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

// GetExercise returns one of the user's exercises, or ErrNotFound.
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

// checkGroups validates a primary and secondary groups for an exercise.
// Deprecated groups may stay on an exercise that already has them (keep)
// but can't be newly chosen.
func checkGroups(ctx context.Context, q queryer, userID, primary int64, secondary []int64, keep map[int64]bool) error {
	seen := map[int64]bool{primary: true}
	all := append([]int64{primary}, secondary...)
	for i, g := range all {
		if i > 0 {
			if seen[g] {
				return invalid("secondary_muscle_group_ids", "must not repeat a group or include the primary")
			}
			seen[g] = true
		}
		var deprecated bool
		err := q.QueryRowContext(ctx, `SELECT deprecated FROM muscle_groups WHERE id = ? AND user_id = ?`, g, userID).Scan(&deprecated)
		field := "secondary_muscle_group_ids"
		if i == 0 {
			field = "primary_muscle_group_id"
		}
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

// firstGroupSQL is true for the muscle-group row m written first, which the
// store still reports as the primary (writeGroupRows writes it first).
// shortcut: M7 shim, replaced by #225 (groups are equal; no primary).
const firstGroupSQL = `m.rowid = (SELECT min(o.rowid) FROM exercise_muscle_groups o WHERE o.exercise_id = m.exercise_id)`

func writeGroups(ctx context.Context, tx *sql.Tx, userID, exerciseID, primary int64, secondary []int64) error {
	return writeGroupRows(ctx, tx, "exercise_muscle_groups", "exercise_id", userID, exerciseID, primary, secondary)
}

// writeGroupRows replaces the muscle-group rows of one exercise or variation
// (table is exercise_muscle_groups or variation_muscle_groups).
func writeGroupRows(ctx context.Context, tx *sql.Tx, table, col string, userID, ownerID, primary int64, secondary []int64) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM `+table+` WHERE `+col+` = ? AND user_id = ?`, ownerID, userID); err != nil {
		return err
	}
	ins := `INSERT INTO ` + table + ` (` + col + `, muscle_group_id, user_id) VALUES (?, ?, ?)`
	if _, err := tx.ExecContext(ctx, ins, ownerID, primary, userID); err != nil {
		return err
	}
	for _, g := range secondary {
		if _, err := tx.ExecContext(ctx, ins, ownerID, g, userID); err != nil {
			return err
		}
	}
	return nil
}

func cleanNotes(p *string) (*string, error) {
	n := optText(p)
	if n != nil && len(*n) > 4000 {
		return nil, invalid("notes", "is at most 4000 characters")
	}
	return n, nil
}

// CreateExercise adds an exercise, its muscle groups and its first variation
// in one transaction.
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

func createExerciseTx(ctx context.Context, tx *sql.Tx, userID int64, n NewExercise) (int64, error) {
	name, err := cleanName("name", n.Name)
	if err != nil {
		return 0, err
	}
	if n.Tracking == "" {
		n.Tracking = TrackingWeightReps
	}
	if n.Load == "" {
		n.Load = LoadWeighted
	}
	if !validTracking(n.Tracking) {
		return 0, invalid("tracking", "must be weight_reps or duration")
	}
	if !validLoad(n.Load) {
		return 0, invalid("load", "must be weighted, bodyweight or assisted")
	}
	vname := DefaultVariation
	if strings.TrimSpace(n.FirstVariationName) != "" {
		if vname, err = cleanName("first_variation_name", n.FirstVariationName); err != nil {
			return 0, err
		}
	}
	notes, err := cleanNotes(n.Notes)
	if err != nil {
		return 0, err
	}
	if err := checkGroups(ctx, tx, userID, n.PrimaryGroupID, n.SecondaryGroupIDs, n.KeepGroups); err != nil {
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
	if err := writeGroups(ctx, tx, userID, id, n.PrimaryGroupID, n.SecondaryGroupIDs); err != nil {
		return 0, err
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO variations (user_id, exercise_id, name, sort_order, tracking, load, notes) VALUES (?, ?, ?, 1, ?, ?, ?)`,
		userID, id, vname, n.Tracking, n.Load, notes); err != nil {
		return 0, err
	}
	return id, nil
}

// UpdateExercise applies a patch. Writing muscle groups replaces them in
// the same transaction. It never touches variants or logged sets.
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
	// shortcut: M7 shim, replaced by #225: tracking and load still change on
	// every variation, and notes on the first one.
	sets, args, vsets, vargs := []string{}, []any{}, []string{}, []any{}
	if p.Name != nil {
		name, err := cleanName("name", *p.Name)
		if err != nil {
			return Exercise{}, err
		}
		sets, args = append(sets, "name = ?"), append(args, name)
	}
	if p.Tracking != nil && *p.Tracking != cur.Tracking {
		if !validTracking(*p.Tracking) {
			return Exercise{}, invalid("tracking", "must be weight_reps or duration")
		}
		if cur.VariantCount > 0 {
			return Exercise{}, conflict("tracking_locked", "Tracking can't change once the exercise has variants.")
		}
		vsets, vargs = append(vsets, "tracking = ?"), append(vargs, *p.Tracking)
	}
	if p.Load != nil && *p.Load != cur.Load {
		if !validLoad(*p.Load) {
			return Exercise{}, invalid("load", "must be weighted, bodyweight or assisted")
		}
		if h, err := exerciseHasHistory(ctx, tx, id); err != nil {
			return Exercise{}, err
		} else if h {
			return Exercise{}, conflict("load_locked", "The load type can't change once the exercise has logged sets.")
		}
		vsets, vargs = append(vsets, "load = ?"), append(vargs, *p.Load)
	}
	if p.NotesSet {
		notes, err := cleanNotes(p.Notes)
		if err != nil {
			return Exercise{}, err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE variations SET notes = ? WHERE id = ?`, notes, cur.Variations[0].ID); err != nil {
			return Exercise{}, err
		}
	}
	if len(vsets) > 0 {
		if _, err := tx.ExecContext(ctx, `UPDATE variations SET `+strings.Join(vsets, ", ")+` WHERE exercise_id = ? AND user_id = ?`,
			append(vargs, id, userID)...); err != nil {
			return Exercise{}, err
		}
	}
	if len(sets) > 0 || len(vsets) > 0 || p.NotesSet {
		sets = append(sets, "updated_at = ?")
		args = append(args, nowTS(), id, userID)
		_, err := tx.ExecContext(ctx, `UPDATE exercises SET `+strings.Join(sets, ", ")+` WHERE id = ? AND user_id = ?`, args...)
		if isUniqueViolation(err) {
			return Exercise{}, errExerciseExists
		}
		if err != nil {
			return Exercise{}, err
		}
	}
	if p.PrimaryGroupID != nil || p.SecondaryGroupIDs != nil {
		primary := cur.PrimaryGroupID
		if p.PrimaryGroupID != nil {
			primary = *p.PrimaryGroupID
		}
		secondary := cur.SecondaryGroupIDs
		if p.SecondaryGroupIDs != nil {
			secondary = *p.SecondaryGroupIDs
		} else {
			// Changing only the primary drops it from the secondaries if it was one.
			kept := []int64{}
			for _, g := range secondary {
				if g != primary {
					kept = append(kept, g)
				}
			}
			secondary = kept
		}
		keep := map[int64]bool{cur.PrimaryGroupID: true}
		for _, g := range cur.SecondaryGroupIDs {
			keep[g] = true
		}
		if err := checkGroups(ctx, tx, userID, primary, secondary, keep); err != nil {
			return Exercise{}, err
		}
		if err := writeGroups(ctx, tx, userID, id, primary, secondary); err != nil {
			return Exercise{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Exercise{}, err
	}
	return GetExercise(ctx, db, userID, id)
}

// SetExerciseArchived archives or unarchives an exercise. Always allowed.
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
// superset uses, with its variations and variants.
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

// ExercisePage is what the exercise page shows (use case 16; the M3
// overview and trends join it later).
type ExercisePage struct {
	Exercise     Exercise
	Variants     []Variant
	Supersets    []Superset
	Overview     ExerciseOverview
	VariantStats []VariantStats
}

// GetExercisePage loads an exercise, all its variants (archived included)
// and the supersets it is in, in a fixed number of queries.
func GetExercisePage(ctx context.Context, db *sql.DB, userID, id int64) (ExercisePage, error) {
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
	ov, stats, err := exerciseOverview(ctx, db, userID, id)
	if err != nil {
		return ExercisePage{}, err
	}
	return ExercisePage{Exercise: e, Variants: vs, Supersets: ss, Overview: ov, VariantStats: stats}, nil
}
