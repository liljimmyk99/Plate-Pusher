package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// RoutineRef names a routine that uses a variant or superset.
type RoutineRef struct {
	ID   int64
	Name string
}

// Variant is the plan for one way of doing an exercise (root AGENTS.md §5).
type Variant struct {
	ID            int64
	ExerciseID    int64
	ExerciseName  string
	Tracking      string
	Load          string
	VariationID   int64
	DisplayName   string  // its variation's (displayNameSQL)
	ShownName     *string // its variation's name when shown
	SupersetID    *int64
	Style         string
	Sets          int64
	Reps          *int64
	Steps         []domain.Step
	TargetWeight  *int64
	TargetSeconds *int64
	ToFailure     bool
	SchemeKey     string
	Archived      bool
	UsedBy        []RoutineRef
	LastDone      *string // date of the last finished workout with a set of it
}

// VariantSpec is a scheme with its target load for a variation.
type VariantSpec struct {
	VariationID int64
	domain.Scheme
}

// TargetPatch is a new target load; which field applies depends on the
// variant's style and tracking.
type TargetPatch struct {
	Weight      *int64
	Seconds     *int64
	StepWeights []int64
}

// schemeErr returns e, a broken scheme rule, as the error the API sends: a
// validation error, or a 400 with e's own code.
func schemeErr(e *domain.SchemeError) error {
	if e.Code == "invalid_request" {
		return invalid(e.Field, e.Issue)
	}
	return badRequest(e.Code, "Invalid "+e.Field+": "+e.Issue+".")
}

var variantSelect = `SELECT v.id, v.exercise_id, e.name, va.tracking, va.load, v.variation_id, ` + displayNameSQL("e", "va") + `, ` + shownNameSQL("va") + `, v.superset_id,
       v.style, v.sets, v.reps, v.target_weight, v.target_seconds, v.to_failure, v.scheme_key, v.archived,
       (SELECT max(w.date) FROM logged_sets s JOIN workout_entries we ON we.id = s.entry_id
          JOIN workouts w ON w.id = we.workout_id WHERE s.variant_id = v.id AND w.finished_at IS NOT NULL)
  FROM variants v
  JOIN exercises e ON e.id = v.exercise_id
  JOIN variations va ON va.id = v.variation_id`

// loadVariants returns full variants matching where, with their steps and
// routine usage, in a fixed number of queries. ctx cancels the query, q is the
// database or a transaction, and userID is the owner. where is a constant "AND
// …" clause on v, e and va (or empty) and args are its arguments.
func loadVariants(ctx context.Context, q queryer, userID int64, where string, args ...any) ([]Variant, error) {
	rows, err := q.QueryContext(ctx, variantSelect+` WHERE v.user_id = ? `+where+
		` ORDER BY va.sort_order, va.id, v.superset_id IS NOT NULL, v.style DESC, v.sets, v.to_failure, v.reps, v.id`,
		append([]any{userID}, args...)...)
	if err != nil {
		return nil, err
	}
	out := []Variant{}
	idx := map[int64]int{}
	for rows.Next() {
		var v Variant
		var ss, reps, tw, tsec sql.NullInt64
		var last, shown sql.NullString
		if err := rows.Scan(&v.ID, &v.ExerciseID, &v.ExerciseName, &v.Tracking, &v.Load, &v.VariationID, &v.DisplayName, &shown,
			&ss, &v.Style, &v.Sets, &reps, &tw, &tsec, &v.ToFailure, &v.SchemeKey, &v.Archived, &last); err != nil {
			rows.Close()
			return nil, err
		}
		v.SupersetID, v.Reps, v.TargetWeight, v.TargetSeconds = nullInt(ss), nullInt(reps), nullInt(tw), nullInt(tsec)
		v.LastDone, v.ShownName = nullStr(last), nullStr(shown)
		v.Steps = []domain.Step{}
		v.UsedBy = []RoutineRef{}
		idx[v.ID] = len(out)
		out = append(out, v)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}
	if err := fillSteps(ctx, q, userID, out, idx); err != nil {
		return nil, err
	}
	if err := fillUsedBy(ctx, q, userID, out, idx); err != nil {
		return nil, err
	}
	return out, nil
}

// fillSteps adds the steps of drop variants to out, where idx gives each
// variant id's index. ctx cancels the query, q is the database or a
// transaction, and userID is the owner. It returns the first read error.
func fillSteps(ctx context.Context, q queryer, userID int64, out []Variant, idx map[int64]int) error {
	rows, err := q.QueryContext(ctx,
		`SELECT s.variant_id, coalesce(s.reps, 0), s.target_weight, s.to_failure FROM variant_steps s JOIN variants v ON v.id = s.variant_id
		  WHERE v.user_id = ? AND v.style = 'drop' ORDER BY s.variant_id, s.position`, userID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var st domain.Step
		if err := rows.Scan(&id, &st.Reps, &st.Weight, &st.ToFailure); err != nil {
			return err
		}
		if i, ok := idx[id]; ok {
			out[i].Steps = append(out[i].Steps, st)
		}
	}
	return rows.Err()
}

// routineUsage lists (variant, routine) pairs: direct routine items, and
// superset members through a routine item that uses their superset.
const routineUsage = `SELECT i.variant_id, r.id, r.name, r.sort_order FROM routine_items i JOIN routines r ON r.id = i.routine_id
   WHERE i.user_id = ? AND i.variant_id IS NOT NULL
  UNION
  SELECT m.variant_id, r.id, r.name, r.sort_order FROM superset_members m
    JOIN routine_items i ON i.superset_id = m.superset_id
    JOIN routines r ON r.id = i.routine_id
   WHERE m.user_id = ?`

// fillUsedBy adds to each variant in out the routines that use it, where idx
// gives each variant id's index. ctx cancels the query, q is the database or a
// transaction, and userID is the owner. It returns the first read error.
func fillUsedBy(ctx context.Context, q queryer, userID int64, out []Variant, idx map[int64]int) error {
	rows, err := q.QueryContext(ctx, `SELECT variant_id, id, name FROM (`+routineUsage+`) ORDER BY sort_order, id`, userID, userID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var vid int64
		var r RoutineRef
		if err := rows.Scan(&vid, &r.ID, &r.Name); err != nil {
			return err
		}
		if i, ok := idx[vid]; ok {
			out[i].UsedBy = append(out[i].UsedBy, r)
		}
	}
	return rows.Err()
}

// GetVariant returns the user's variant with this id, or ErrNotFound. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner.
func GetVariant(ctx context.Context, q queryer, userID, id int64) (Variant, error) {
	vs, err := loadVariants(ctx, q, userID, `AND v.id = ?`, id)
	if err != nil {
		return Variant{}, err
	}
	if len(vs) == 0 {
		return Variant{}, ErrNotFound
	}
	return vs[0], nil
}

// ListVariants returns the variants of the exercise exerciseID, isolated then
// superset ones, or ErrNotFound. ctx cancels the work, db is the database and
// userID is the signed-in user. Archived ones are left out unless
// includeArchived is true.
func ListVariants(ctx context.Context, db *sql.DB, userID, exerciseID int64, includeArchived bool) ([]Variant, error) {
	ok, err := exists(ctx, db, `SELECT 1 FROM exercises WHERE id = ? AND user_id = ?`, exerciseID, userID)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, ErrNotFound
	}
	where := `AND v.exercise_id = ?`
	if !includeArchived {
		where += ` AND v.archived = 0`
	}
	return loadVariants(ctx, db, userID, where, exerciseID)
}

// getOrCreateVariant finds the variant for spec in the given context (isolated
// when supersetID is nil) or creates it. existed reports which; an existing
// variant's target load is left unchanged. ctx cancels the work, tx is the
// caller's transaction and userID is the owner. It returns the variant's id,
// or an error when the variation isn't theirs or the scheme is invalid.
func getOrCreateVariant(ctx context.Context, tx *sql.Tx, userID int64, spec VariantSpec, supersetID *int64) (id int64, existed bool, err error) {
	var exerciseID int64
	var tracking string
	err = tx.QueryRowContext(ctx,
		`SELECT va.exercise_id, va.tracking FROM variations va WHERE va.id = ? AND va.user_id = ?`, spec.VariationID, userID).Scan(&exerciseID, &tracking)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, invalid("variation_id", "is not one of your variations")
	}
	if err != nil {
		return 0, false, err
	}
	key, serr := domain.Validate(tracking, spec.Scheme)
	if serr != nil {
		return 0, false, schemeErr(serr)
	}
	err = tx.QueryRowContext(ctx,
		`SELECT id FROM variants WHERE variation_id = ? AND style = ? AND scheme_key = ? AND superset_id IS ?`,
		spec.VariationID, spec.Style, key, supersetID).Scan(&id)
	if err == nil {
		return id, true, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, false, err
	}
	var reps any
	if spec.Style == domain.StyleStraight && spec.Reps != nil {
		reps = *spec.Reps
	}
	res, err := tx.ExecContext(ctx,
		`INSERT INTO variants (user_id, exercise_id, variation_id, superset_id, style, sets, reps, scheme_key, target_weight, target_seconds, to_failure)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		userID, exerciseID, spec.VariationID, supersetID, spec.Style, spec.Sets, reps, key, spec.TargetWeight, spec.TargetSeconds, spec.Style == domain.StyleStraight && spec.ToFailure)
	if err != nil {
		return 0, false, err
	}
	id, _ = res.LastInsertId()
	for i, st := range spec.Steps {
		var stepReps any
		if !st.ToFailure {
			stepReps = st.Reps
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO variant_steps (variant_id, position, reps, target_weight, to_failure) VALUES (?, ?, ?, ?, ?)`,
			id, i+1, stepReps, st.Weight, st.ToFailure); err != nil {
			return 0, false, err
		}
	}
	if err := recordTarget(ctx, tx, id); err != nil {
		return 0, false, err
	}
	return id, false, nil
}

// CreateVariant gets or creates the isolated variant that spec describes. ctx
// cancels the work, db is the database and userID is the signed-in user. It
// returns the variant and whether the scheme already existed for the
// variation; that variant is returned unchanged (409 variant_exists at the
// API).
func CreateVariant(ctx context.Context, db *sql.DB, userID int64, spec VariantSpec) (Variant, bool, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Variant{}, false, err
	}
	defer tx.Rollback()
	id, existed, err := getOrCreateVariant(ctx, tx, userID, spec, nil)
	if err != nil {
		return Variant{}, false, err
	}
	if err := tx.Commit(); err != nil {
		return Variant{}, false, err
	}
	v, err := GetVariant(ctx, db, userID, id)
	return v, existed, err
}

// UpdateVariantTarget changes a variant's target load only: never its scheme,
// another variant or a logged set. ctx cancels the work, db is the database,
// userID is the signed-in user and id is the variant and p the new target,
// which must fit its style and tracking. It returns the updated variant, or
// ErrNotFound when it isn't one of the user's.
func UpdateVariantTarget(ctx context.Context, db *sql.DB, userID, id int64, p TargetPatch) (Variant, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Variant{}, err
	}
	defer tx.Rollback()
	v, err := GetVariant(ctx, tx, userID, id)
	if err != nil {
		return Variant{}, err
	}
	switch {
	case v.Style == domain.StyleDrop:
		if p.Weight != nil || p.Seconds != nil {
			return Variant{}, invalid("step_weights", "set a drop set's target")
		}
		if len(p.StepWeights) != len(v.Steps) {
			return Variant{}, invalid("step_weights", "need one weight per step")
		}
		for i, w := range p.StepWeights {
			if e := domain.CheckWeight("step_weights", w); e != nil {
				return Variant{}, schemeErr(e)
			}
			if _, err := tx.ExecContext(ctx, `UPDATE variant_steps SET target_weight = ? WHERE variant_id = ? AND position = ?`,
				w, id, i+1); err != nil {
				return Variant{}, err
			}
		}
	case v.Tracking == domain.TrackingDuration && v.ToFailure:
		return Variant{}, invalid("target_seconds", "a timed set to failure has no target time")
	case v.Tracking == domain.TrackingDuration:
		if p.Seconds == nil || p.Weight != nil || p.StepWeights != nil {
			return Variant{}, invalid("target_seconds", "is required for a duration exercise")
		}
		if e := domain.CheckSeconds("target_seconds", *p.Seconds); e != nil {
			return Variant{}, schemeErr(e)
		}
		if _, err := tx.ExecContext(ctx, `UPDATE variants SET target_seconds = ? WHERE id = ?`, *p.Seconds, id); err != nil {
			return Variant{}, err
		}
	default:
		if p.Weight == nil || p.Seconds != nil || p.StepWeights != nil {
			return Variant{}, invalid("target_weight", "is required")
		}
		if e := domain.CheckWeight("target_weight", *p.Weight); e != nil {
			return Variant{}, schemeErr(e)
		}
		if _, err := tx.ExecContext(ctx, `UPDATE variants SET target_weight = ? WHERE id = ?`, *p.Weight, id); err != nil {
			return Variant{}, err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE variants SET updated_at = ? WHERE id = ?`, nowTS(), id); err != nil {
		return Variant{}, err
	}
	if err := recordTarget(ctx, tx, id); err != nil {
		return Variant{}, err
	}
	if err := tx.Commit(); err != nil {
		return Variant{}, err
	}
	return GetVariant(ctx, db, userID, id)
}

// SetVariantArchived archives a variant, or unarchives it when archived is
// false. Always allowed. ctx cancels the work, db is the database, userID is
// the signed-in user and id is the variant. It returns the updated variant, or
// ErrNotFound when it isn't one of the user's.
func SetVariantArchived(ctx context.Context, db *sql.DB, userID, id int64, archived bool) (Variant, error) {
	res, err := db.ExecContext(ctx, `UPDATE variants SET archived = ? WHERE id = ? AND user_id = ?`, archived, id, userID)
	if err != nil {
		return Variant{}, err
	}
	if c, _ := res.RowsAffected(); c == 0 {
		return Variant{}, ErrNotFound
	}
	return GetVariant(ctx, db, userID, id)
}

// DeleteVariant deletes a variant with no history that no routine or superset
// uses. ctx cancels the work, db is the database, userID is the signed-in user
// and id is the variant. It returns ErrNotFound when it isn't one of the
// user's, 409 variant_has_history or 409 variant_in_use.
func DeleteVariant(ctx context.Context, db *sql.DB, userID, id int64) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := GetVariant(ctx, tx, userID, id); err != nil {
		return err
	}
	if h, err := variantHasHistory(ctx, tx, id); err != nil {
		return err
	} else if h {
		return conflict("variant_has_history", "This variant has logged sets. Archive it instead.")
	}
	used, err := exists(ctx, tx,
		`SELECT 1 FROM routine_items WHERE variant_id = ? UNION ALL SELECT 1 FROM superset_members WHERE variant_id = ?`, id, id)
	if err != nil {
		return err
	}
	if used {
		return conflict("variant_in_use", "A routine or superset uses this variant. Remove it there first, or archive it.")
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM variants WHERE id = ? AND user_id = ?`, id, userID); err != nil {
		return err
	}
	return tx.Commit()
}

// placeholders returns "?, ?, ?" for n values.
func placeholders(n int) string {
	if n == 0 {
		return ""
	}
	return strings.Repeat("?, ", n-1) + "?"
}
