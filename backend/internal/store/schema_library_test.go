package store

import (
	"context"
	"database/sql"
	"strings"
	"testing"
)

// Constraint tests for migration 0002 (issue #12). They write SQL directly so
// the schema is the safety net even if the store has a bug.

type schemaFixture struct {
	db                   *sql.DB
	u1, u2               int64
	g1, g2, gOther       int64 // g1, g2 belong to u1; gOther to u2
	ex1, exOther         int64
	var1, varOther       int64
	routine1, routineOth int64
}

// mustExec runs q with args on db and returns the last inserted row's id. An
// error fails t.
func mustExec(t *testing.T, db *sql.DB, q string, args ...any) int64 {
	t.Helper()
	res, err := db.Exec(q, args...)
	if err != nil {
		t.Fatalf("%s: %v", q, err)
	}
	id, _ := res.LastInsertId()
	return id
}

// wantFail fails t unless running q with args on db gives an error; what names
// the case in the message.
func wantFail(t *testing.T, db *sql.DB, what, q string, args ...any) {
	t.Helper()
	if _, err := db.Exec(q, args...); err == nil {
		t.Fatalf("%s: expected a constraint error", what)
	}
}

// newSchemaFixture returns two users in a new database with rows added by plain
// SQL: groups, an exercise, a variation and a routine for the first, and the
// same (with one group) for the second. An error fails t.
func newSchemaFixture(t *testing.T) *schemaFixture {
	t.Helper()
	db := NewTestDB(t)
	ctx := context.Background()
	f := &schemaFixture{db: db}
	var err error
	if f.u1, err = AddUser(ctx, db, NewUser{Username: "one", PasswordHash: "h", Role: RoleMember}); err != nil {
		t.Fatal(err)
	}
	if f.u2, err = AddUser(ctx, db, NewUser{Username: "two", PasswordHash: "h", Role: RoleMember}); err != nil {
		t.Fatal(err)
	}
	f.g1 = mustExec(t, db, `INSERT INTO muscle_groups (user_id, name) VALUES (?, 'Test A')`, f.u1)
	f.g2 = mustExec(t, db, `INSERT INTO muscle_groups (user_id, name) VALUES (?, 'Test B')`, f.u1)
	f.gOther = mustExec(t, db, `INSERT INTO muscle_groups (user_id, name) VALUES (?, 'Test A')`, f.u2)
	f.ex1 = mustExec(t, db, `INSERT INTO exercises (user_id, name) VALUES (?, 'Curl')`, f.u1)
	f.exOther = mustExec(t, db, `INSERT INTO exercises (user_id, name) VALUES (?, 'Curl')`, f.u2)
	f.var1 = mustExec(t, db, `INSERT INTO variations (user_id, exercise_id, name) VALUES (?, ?, 'Standard')`, f.u1, f.ex1)
	f.varOther = mustExec(t, db, `INSERT INTO variations (user_id, exercise_id, name) VALUES (?, ?, 'Standard')`, f.u2, f.exOther)
	f.routine1 = mustExec(t, db, `INSERT INTO routines (user_id, name) VALUES (?, 'R')`, f.u1)
	f.routineOth = mustExec(t, db, `INSERT INTO routines (user_id, name) VALUES (?, 'R')`, f.u2)
	return f
}

func TestSchemaHasNoFloatColumns(t *testing.T) {
	db := NewTestDB(t)
	rows, err := db.Query(`SELECT m.name, p.name, p.type FROM sqlite_schema m, pragma_table_info(m.name) p WHERE m.type = 'table'`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var table, col, typ string
		if err := rows.Scan(&table, &col, &typ); err != nil {
			t.Fatal(err)
		}
		if u := strings.ToUpper(typ); strings.Contains(u, "REAL") || strings.Contains(u, "FLOA") || strings.Contains(u, "DOUB") || strings.Contains(u, "NUMERIC") {
			t.Errorf("%s.%s is %s; weights and durations are integers", table, col, typ)
		}
	}
}

func TestSchemaNamesAreUniqueCaseInsensitively(t *testing.T) {
	f := newSchemaFixture(t)
	wantFail(t, f.db, "muscle group", `INSERT INTO muscle_groups (user_id, name) VALUES (?, 'test a')`, f.u1)
	wantFail(t, f.db, "exercise", `INSERT INTO exercises (user_id, name) VALUES (?, 'CURL')`, f.u1)
	wantFail(t, f.db, "variation", `INSERT INTO variations (user_id, exercise_id, name) VALUES (?, ?, 'standard')`, f.u1, f.ex1)
	mustExec(t, f.db, `INSERT INTO routine_groups (user_id, name) VALUES (?, 'Legs')`, f.u1)
	wantFail(t, f.db, "routine group", `INSERT INTO routine_groups (user_id, name) VALUES (?, 'LEGS')`, f.u1)
	mustExec(t, f.db, `INSERT INTO exercise_aliases (user_id, exercise_id, alias) VALUES (?, ?, 'DB Curl')`, f.u1, f.ex1)
	wantFail(t, f.db, "alias", `INSERT INTO exercise_aliases (user_id, exercise_id, alias) VALUES (?, ?, 'db curl')`, f.u1, f.ex1)
	// Another user may use the same names.
	mustExec(t, f.db, `INSERT INTO routine_groups (user_id, name) VALUES (?, 'Legs')`, f.u2)
}

// Muscle groups are equal (migration 0012): no primary, each group once.
func TestSchemaExerciseMuscleGroups(t *testing.T) {
	f := newSchemaFixture(t)
	ins := `INSERT INTO exercise_muscle_groups (exercise_id, muscle_group_id, user_id) VALUES (?, ?, ?)`
	mustExec(t, f.db, ins, f.ex1, f.g1, f.u1)
	mustExec(t, f.db, ins, f.ex1, f.g2, f.u1)
	wantFail(t, f.db, "same group twice", ins, f.ex1, f.g2, f.u1)
	wantFail(t, f.db, "other user's group", ins, f.ex1, f.gOther, f.u1)
	wantFail(t, f.db, "delete a group in use", `DELETE FROM muscle_groups WHERE id = ?`, f.g1)
}

func TestSchemaVariantUniquenessPerContext(t *testing.T) {
	f := newSchemaFixture(t)
	ins := `INSERT INTO variants (user_id, exercise_id, variation_id, superset_id, style, sets, reps, scheme_key, target_weight) VALUES (?, ?, ?, ?, 'straight', 3, 14, '3x14', 9500)`
	mustExec(t, f.db, ins, f.u1, f.ex1, f.var1, nil)
	wantFail(t, f.db, "same isolated scheme", ins, f.u1, f.ex1, f.var1, nil)
	// 4 × 10 is another variant; so is the same scheme in a superset.
	mustExec(t, f.db, `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, reps, scheme_key, target_weight) VALUES (?, ?, ?, 'straight', 4, 10, '4x10', 11500)`, f.u1, f.ex1, f.var1)
	ss := mustExec(t, f.db, `INSERT INTO supersets (user_id) VALUES (?)`, f.u1)
	mustExec(t, f.db, ins, f.u1, f.ex1, f.var1, ss)
	wantFail(t, f.db, "same scheme twice in a superset", ins, f.u1, f.ex1, f.var1, ss)
	// The same scheme as a drop set is another variant.
	mustExec(t, f.db, `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, scheme_key) VALUES (?, ?, ?, 'drop', 3, '3x14')`, f.u1, f.ex1, f.var1)
	// Never negative, never another user's or another exercise's variation.
	wantFail(t, f.db, "negative weight", `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, reps, scheme_key, target_weight) VALUES (?, ?, ?, 'straight', 5, 5, '5x5', -1)`, f.u1, f.ex1, f.var1)
	wantFail(t, f.db, "other user's variation", `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, reps, scheme_key) VALUES (?, ?, ?, 'straight', 5, 5, '5x5')`, f.u1, f.ex1, f.varOther)
	wantFail(t, f.db, "other user's exercise", `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, reps, scheme_key) VALUES (?, ?, ?, 'straight', 5, 5, '5x5')`, f.u1, f.exOther, f.varOther)
}

func TestSchemaSupersetMembersBelongToTheirSuperset(t *testing.T) {
	f := newSchemaFixture(t)
	ss := mustExec(t, f.db, `INSERT INTO supersets (user_id) VALUES (?)`, f.u1)
	ss2 := mustExec(t, f.db, `INSERT INTO supersets (user_id) VALUES (?)`, f.u1)
	vIn := mustExec(t, f.db, `INSERT INTO variants (user_id, exercise_id, variation_id, superset_id, style, sets, reps, scheme_key) VALUES (?, ?, ?, ?, 'straight', 3, 10, '3x10')`, f.u1, f.ex1, f.var1, ss)
	vIso := mustExec(t, f.db, `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, reps, scheme_key) VALUES (?, ?, ?, 'straight', 3, 10, '3x10')`, f.u1, f.ex1, f.var1)
	mustExec(t, f.db, `INSERT INTO superset_members (superset_id, user_id, position, variant_id) VALUES (?, ?, 1, ?)`, ss, f.u1, vIn)
	wantFail(t, f.db, "same variant twice", `INSERT INTO superset_members (superset_id, user_id, position, variant_id) VALUES (?, ?, 2, ?)`, ss, f.u1, vIn)
	wantFail(t, f.db, "isolated variant as member", `INSERT INTO superset_members (superset_id, user_id, position, variant_id) VALUES (?, ?, 2, ?)`, ss, f.u1, vIso)
	wantFail(t, f.db, "another superset's variant", `INSERT INTO superset_members (superset_id, user_id, position, variant_id) VALUES (?, ?, 1, ?)`, ss2, f.u1, vIn)
}

func TestSchemaRoutineItemsAndGroups(t *testing.T) {
	f := newSchemaFixture(t)
	v := mustExec(t, f.db, `INSERT INTO variants (user_id, exercise_id, variation_id, style, sets, reps, scheme_key) VALUES (?, ?, ?, 'straight', 3, 10, '3x10')`, f.u1, f.ex1, f.var1)
	ss := mustExec(t, f.db, `INSERT INTO supersets (user_id) VALUES (?)`, f.u1)
	vSS := mustExec(t, f.db, `INSERT INTO variants (user_id, exercise_id, variation_id, superset_id, style, sets, reps, scheme_key) VALUES (?, ?, ?, ?, 'straight', 3, 10, '3x10')`, f.u1, f.ex1, f.var1, ss)
	mustExec(t, f.db, `INSERT INTO routine_items (routine_id, user_id, position, variant_id) VALUES (?, ?, 1, ?)`, f.routine1, f.u1, v)
	mustExec(t, f.db, `INSERT INTO routine_items (routine_id, user_id, position, superset_id) VALUES (?, ?, 2, ?)`, f.routine1, f.u1, ss)
	wantFail(t, f.db, "both", `INSERT INTO routine_items (routine_id, user_id, position, variant_id, superset_id) VALUES (?, ?, 3, ?, ?)`, f.routine1, f.u1, v, ss)
	wantFail(t, f.db, "neither", `INSERT INTO routine_items (routine_id, user_id, position) VALUES (?, ?, 3)`, f.routine1, f.u1)
	wantFail(t, f.db, "superset variant as item", `INSERT INTO routine_items (routine_id, user_id, position, variant_id) VALUES (?, ?, 3, ?)`, f.routine1, f.u1, vSS)
	wantFail(t, f.db, "other user's routine", `INSERT INTO routine_items (routine_id, user_id, position, variant_id) VALUES (?, ?, 3, ?)`, f.routineOth, f.u1, v)

	g := mustExec(t, f.db, `INSERT INTO routine_groups (user_id, name) VALUES (?, 'Arms')`, f.u1)
	gOther := mustExec(t, f.db, `INSERT INTO routine_groups (user_id, name) VALUES (?, 'Arms')`, f.u2)
	mustExec(t, f.db, `UPDATE routines SET group_id = ? WHERE id = ?`, g, f.routine1)
	wantFail(t, f.db, "other user's group", `UPDATE routines SET group_id = ? WHERE id = ?`, gOther, f.routine1)
	wantFail(t, f.db, "other user's group on insert", `INSERT INTO routines (user_id, group_id, name) VALUES (?, ?, 'X')`, f.u1, gOther)
	// Deleting a group keeps its routines, with no group.
	mustExec(t, f.db, `DELETE FROM routine_groups WHERE id = ?`, g)
	var group sql.NullInt64
	if err := f.db.QueryRow(`SELECT group_id FROM routines WHERE id = ?`, f.routine1).Scan(&group); err != nil || group.Valid {
		t.Fatalf("group_id = %v, %v", group, err)
	}
}
