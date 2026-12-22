package store

import (
	"context"
	"database/sql"
	"testing"
)

// Constraint tests for migration 0003 (issue #27): the log tables. They write
// SQL directly so the schema is the safety net even if the store has a bug.

type logFixture struct {
	*schemaFixture
	variant, ssVariant, superset, variantOther int64
}

// newLogFixture returns a schema fixture with variants added by plain SQL: an
// isolated and a superset one for the first user and an isolated one for the
// second. An error fails t.
func newLogFixture(t *testing.T) *logFixture {
	t.Helper()
	f := &logFixture{schemaFixture: newSchemaFixture(t)}
	f.variant = mustExec(t, f.db, `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, reps, scheme_key, target_weight) VALUES (?, ?, ?, 'straight', 3, 10, '3x10', 9500)`, f.u1, f.ex1, f.var1)
	f.superset = mustExec(t, f.db, `INSERT INTO supersets (user_id) VALUES (?)`, f.u1)
	f.ssVariant = mustExec(t, f.db, `INSERT INTO variants (user_id, exercise_id, variation_id, superset_id, style, sets, reps, scheme_key, target_weight) VALUES (?, ?, ?, ?, 'straight', 3, 10, '3x10', 9500)`, f.u1, f.ex1, f.var1, f.superset)
	f.variantOther = mustExec(t, f.db, `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, reps, scheme_key, target_weight) VALUES (?, ?, ?, 'straight', 3, 10, '3x10', 9500)`, f.u2, f.exOther, f.varOther)
	return f
}

// workout inserts a workout for user, finished or still in progress, and returns
// its id. An error fails t.
func (f *logFixture) workout(t *testing.T, user int64, finished bool) int64 {
	t.Helper()
	var fin any
	if finished {
		fin = "2026-11-28T10:00:00Z"
	}
	return mustExec(t, f.db, `INSERT INTO workouts (user_id, date, finished_at) VALUES (?, '2026-11-28', ?)`, user, fin)
}

func TestSchemaOneWorkoutInProgress(t *testing.T) {
	f := newLogFixture(t)
	f.workout(t, f.u1, false)
	wantFail(t, f.db, "second in progress", `INSERT INTO workouts (user_id, date) VALUES (?, '2026-11-28')`, f.u1)
	// Finished ones don't count, and another user has their own.
	f.workout(t, f.u1, true)
	f.workout(t, f.u2, false)
	wantFail(t, f.db, "bad date", `INSERT INTO workouts (user_id, date, finished_at) VALUES (?, '28/11/2026', 'x')`, f.u1)
	wantFail(t, f.db, "other user's routine", `INSERT INTO workouts (user_id, routine_id, date, finished_at) VALUES (?, ?, '2026-11-28', 'x')`, f.u1, f.routineOth)
}

func TestSchemaWorkoutEntriesAndSets(t *testing.T) {
	f := newLogFixture(t)
	w := f.workout(t, f.u1, false)
	e := mustExec(t, f.db, `INSERT INTO workout_entries (workout_id, user_id, position, variant_id) VALUES (?, ?, 1, ?)`, w, f.u1, f.variant)
	mustExec(t, f.db, `INSERT INTO workout_entries (workout_id, user_id, position, superset_id) VALUES (?, ?, 2, ?)`, w, f.u1, f.superset)
	wantFail(t, f.db, "both", `INSERT INTO workout_entries (workout_id, user_id, position, variant_id, superset_id) VALUES (?, ?, 3, ?, ?)`, w, f.u1, f.variant, f.superset)
	wantFail(t, f.db, "neither", `INSERT INTO workout_entries (workout_id, user_id, position) VALUES (?, ?, 3)`, w, f.u1)
	wantFail(t, f.db, "superset variant as entry", `INSERT INTO workout_entries (workout_id, user_id, position, variant_id) VALUES (?, ?, 3, ?)`, w, f.u1, f.ssVariant)
	wantFail(t, f.db, "other user's variant", `INSERT INTO workout_entries (workout_id, user_id, position, variant_id) VALUES (?, ?, 3, ?)`, w, f.u1, f.variantOther)
	wantFail(t, f.db, "bad status", `INSERT INTO workout_entries (workout_id, user_id, position, variant_id, status) VALUES (?, ?, 3, ?, 'maybe')`, w, f.u1, f.variant)

	s := mustExec(t, f.db, `INSERT INTO logged_sets (user_id, entry_id, variant_id, set_number, client_id) VALUES (?, ?, ?, 1, 'c1')`, f.u1, e, f.variant)
	wantFail(t, f.db, "same set number", `INSERT INTO logged_sets (user_id, entry_id, variant_id, set_number) VALUES (?, ?, ?, 1)`, f.u1, e, f.variant)
	wantFail(t, f.db, "same client id", `INSERT INTO logged_sets (user_id, entry_id, variant_id, set_number, client_id) VALUES (?, ?, ?, 2, 'c1')`, f.u1, e, f.variant)
	wantFail(t, f.db, "other user's variant", `INSERT INTO logged_sets (user_id, entry_id, variant_id, set_number) VALUES (?, ?, ?, 2)`, f.u1, e, f.variantOther)

	mustExec(t, f.db, `INSERT INTO set_segments (logged_set_id, position, weight, reps) VALUES (?, 1, 13500, 10)`, s)
	mustExec(t, f.db, `INSERT INTO set_segments (logged_set_id, position, weight, reps) VALUES (?, 2, 11500, 8)`, s)
	wantFail(t, f.db, "negative weight", `INSERT INTO set_segments (logged_set_id, position, weight, reps) VALUES (?, 3, -1, 8)`, s)
	wantFail(t, f.db, "reps and seconds", `INSERT INTO set_segments (logged_set_id, position, weight, reps, seconds) VALUES (?, 3, 0, 8, 60)`, s)
	wantFail(t, f.db, "neither reps nor seconds", `INSERT INTO set_segments (logged_set_id, position, weight) VALUES (?, 3, 0)`, s)

	// Deleting the workout removes its entries, sets and segments.
	mustExec(t, f.db, `DELETE FROM workouts WHERE id = ?`, w)
	var n int
	if err := f.db.QueryRow(`SELECT (SELECT count(*) FROM workout_entries) + (SELECT count(*) FROM logged_sets) + (SELECT count(*) FROM set_segments)`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("left %d rows, %v", n, err)
	}
}

func TestSchemaHistorySafetyNets(t *testing.T) {
	f := newLogFixture(t)
	w := f.workout(t, f.u1, true)
	e := mustExec(t, f.db, `INSERT INTO workout_entries (workout_id, user_id, position, variant_id, status) VALUES (?, ?, 1, ?, 'done')`, w, f.u1, f.variant)
	mustExec(t, f.db, `INSERT INTO logged_sets (user_id, entry_id, variant_id, set_number) VALUES (?, ?, ?, 1)`, f.u1, e, f.variant)
	mustExec(t, f.db, `INSERT INTO workout_entries (workout_id, user_id, position, superset_id, status) VALUES (?, ?, 2, ?, 'skipped')`, w, f.u1, f.superset)

	wantFail(t, f.db, "delete a variant with history", `DELETE FROM variants WHERE id = ?`, f.variant)
	wantFail(t, f.db, "delete its exercise", `DELETE FROM exercises WHERE id = ?`, f.ex1)
	wantFail(t, f.db, "delete its variation", `DELETE FROM variations WHERE id = ?`, f.var1)
	wantFail(t, f.db, "delete a superset with history", `DELETE FROM supersets WHERE id = ?`, f.superset)
	wantFail(t, f.db, "change the load", `UPDATE exercises SET load = 'assisted' WHERE id = ?`, f.ex1)
	// Archiving is always allowed.
	mustExec(t, f.db, `UPDATE variants SET archived = 1 WHERE id = ?`, f.variant)
	mustExec(t, f.db, `UPDATE exercises SET archived = 1, name = 'Renamed' WHERE id = ?`, f.ex1)

	// The store's checks agree.
	ctx := context.Background()
	for name, check := range map[string]func(context.Context, queryer, int64) (bool, error){
		"exercise":  func(c context.Context, q queryer, _ int64) (bool, error) { return exerciseHasHistory(c, q, f.ex1) },
		"variation": func(c context.Context, q queryer, _ int64) (bool, error) { return variationHasHistory(c, q, f.var1) },
		"variant":   func(c context.Context, q queryer, _ int64) (bool, error) { return variantHasHistory(c, q, f.variant) },
		"superset":  func(c context.Context, q queryer, _ int64) (bool, error) { return supersetHasHistory(c, q, f.superset) },
	} {
		if h, err := check(ctx, f.db, 0); err != nil || !h {
			t.Errorf("%s has history = %v, %v", name, h, err)
		}
	}
	if h, err := variantHasHistory(ctx, f.db, f.variantOther); err != nil || h {
		t.Errorf("unused variant has history = %v, %v", h, err)
	}
}

func TestSchemaDeletingARoutineKeepsItsWorkouts(t *testing.T) {
	f := newLogFixture(t)
	w := mustExec(t, f.db, `INSERT INTO workouts (user_id, routine_id, routine_name, date, finished_at) VALUES (?, ?, 'R', '2026-11-28', 'x')`, f.u1, f.routine1)
	mustExec(t, f.db, `DELETE FROM routines WHERE id = ?`, f.routine1)
	var rid sql.NullInt64
	var name string
	if err := f.db.QueryRow(`SELECT routine_id, routine_name FROM workouts WHERE id = ?`, w).Scan(&rid, &name); err != nil || rid.Valid || name != "R" {
		t.Fatalf("workout after routine delete = %v %q %v", rid, name, err)
	}
}
