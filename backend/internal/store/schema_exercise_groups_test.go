package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"slices"
	"testing"
	"testing/fstest"

	"github.com/liljimmyk99/plate-pusher/backend/migrations"
)

// openAt returns a database migrated up to, but not including, migration version
// before. It is in a temporary folder of t and closed when the test ends; an
// error fails t.
func openAt(t *testing.T, before string) *sql.DB {
	t.Helper()
	db, err := Open(filepath.Join(t.TempDir(), "old.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	old := fstest.MapFS{}
	names, _ := fs.Glob(migrations.FS, "*.sql")
	for _, n := range names {
		if n < before {
			b, _ := fs.ReadFile(migrations.FS, n)
			old[n] = &fstest.MapFile{Data: b}
		}
	}
	if err := migrate(context.Background(), db, old); err != nil {
		t.Fatal(err)
	}
	return db
}

// dumpRows returns every row of the query q on db as text, to compare tables
// exactly. An error fails t.
func dumpRows(t *testing.T, db *sql.DB, q string) []string {
	t.Helper()
	rows, err := db.Query(q)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	cols, _ := rows.Columns()
	out := []string{}
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			t.Fatal(err)
		}
		out = append(out, fmt.Sprintf("%#v", vals))
	}
	return out
}

// Migration 0012 (exercises as group titles) on a database at 0011.
func TestMigration0012ExerciseGroups(t *testing.T) {
	ctx := context.Background()
	db := openAt(t, "0012")
	for _, q := range []string{
		`INSERT INTO users (id, username, password_hash) VALUES (1, 'one', 'x'), (2, 'two', 'x')`,
		`INSERT INTO muscle_groups (id, user_id, name, sort_order) VALUES (1, 1, 'Arms', 1), (2, 1, 'Chest', 2), (3, 1, 'Shoulders', 3), (4, 1, 'Back', 4), (9, 2, 'Arms', 1)`,
		// Curl: two variations; Incline has its own notes and groups (Shoulders
		// is an extra, Arms a duplicate of the exercise's).
		`INSERT INTO exercises (id, user_id, name, tracking, load, notes) VALUES (1, 1, 'Curl', 'weight_reps', 'weighted', 'Elbows in')`,
		`INSERT INTO exercise_muscle_groups (exercise_id, muscle_group_id, user_id, is_primary) VALUES (1, 2, 1, 0), (1, 1, 1, 1)`,
		`INSERT INTO variations (id, user_id, exercise_id, name, sort_order) VALUES (1, 1, 1, 'Standard', 1)`,
		`INSERT INTO variations (id, user_id, exercise_id, name, sort_order, notes) VALUES (2, 1, 1, 'Incline', 2, 'Lean back')`,
		`INSERT INTO variation_muscle_groups (variation_id, muscle_group_id, user_id, is_primary) VALUES (2, 3, 1, 1), (2, 1, 1, 0)`,
		// Plank: a timed bodyweight exercise with one "Standard" variation.
		`INSERT INTO exercises (id, user_id, name, tracking, load) VALUES (2, 1, 'Plank', 'duration', 'bodyweight')`,
		`INSERT INTO exercise_muscle_groups (exercise_id, muscle_group_id, user_id, is_primary) VALUES (2, 4, 1, 1)`,
		`INSERT INTO variations (id, user_id, exercise_id, name, sort_order) VALUES (3, 1, 2, 'Standard', 1)`,
		// Pull-up: assisted, one variation not called Standard, with history.
		`INSERT INTO exercises (id, user_id, name, load, notes) VALUES (3, 1, 'Pull-up', 'assisted', 'Full hang')`,
		`INSERT INTO exercise_muscle_groups (exercise_id, muscle_group_id, user_id, is_primary) VALUES (3, 4, 1, 1)`,
		`INSERT INTO variations (id, user_id, exercise_id, name, sort_order, notes) VALUES (4, 1, 3, 'Neutral', 1, 'Full hang')`,
		`INSERT INTO exercise_aliases (id, user_id, exercise_id, alias) VALUES (1, 1, 3, 'Chin-up')`,
		`INSERT INTO variants (id, user_id, exercise_id, variation_id, style, sets, reps, scheme_key, target_weight) VALUES (1, 1, 3, 4, 'straight', 3, 8, '3x8', 2500)`,
		`INSERT INTO variants (id, user_id, exercise_id, variation_id, style, sets, reps, scheme_key, target_weight) VALUES (2, 1, 1, 1, 'straight', 3, 10, '3x10', 3000)`,
		`INSERT INTO workouts (id, user_id, date, finished_at) VALUES (1, 1, '2026-11-02', '2026-11-02T10:00:00Z')`,
		`INSERT INTO workout_entries (id, workout_id, user_id, position, variant_id, status) VALUES (1, 1, 1, 1, 1, 'done'), (2, 1, 1, 2, 2, 'done')`,
		`INSERT INTO logged_sets (id, user_id, entry_id, variant_id, set_number) VALUES (1, 1, 1, 1, 1), (2, 1, 1, 1, 2), (3, 1, 2, 2, 1)`,
		`INSERT INTO set_segments (logged_set_id, position, weight, reps) VALUES (1, 1, 2500, 8), (2, 1, 2000, 8), (3, 1, 3000, 10), (3, 2, 2000, 6)`,
		`INSERT INTO set_segments (logged_set_id, position, weight, to_failure) VALUES (2, 2, 1500, 1)`,
		// Another user's exercise.
		`INSERT INTO exercises (id, user_id, name, notes) VALUES (4, 2, 'Curl', 'Theirs')`,
		`INSERT INTO exercise_muscle_groups (exercise_id, muscle_group_id, user_id, is_primary) VALUES (4, 9, 2, 1)`,
		`INSERT INTO variations (id, user_id, exercise_id, name, sort_order) VALUES (5, 2, 4, 'Standard', 1)`,
	} {
		if _, err := db.ExecContext(ctx, q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	const setsQ = `SELECT * FROM logged_sets ORDER BY id`
	const segsQ = `SELECT * FROM set_segments ORDER BY logged_set_id, position`
	setsBefore, segsBefore := dumpRows(t, db, setsQ), dumpRows(t, db, segsQ)

	if err := Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}

	// Logged sets are byte-identical.
	if got := dumpRows(t, db, setsQ); !slices.Equal(got, setsBefore) {
		t.Errorf("logged_sets changed:\n%v\n%v", setsBefore, got)
	}
	if got := dumpRows(t, db, segsQ); !slices.Equal(got, segsBefore) {
		t.Errorf("set_segments changed:\n%v\n%v", segsBefore, got)
	}

	// Variations carry tracking, load and notes; only a lone Standard loses its name.
	want := []string{
		`1|Standard|weight_reps|weighted|Elbows in`,
		"2|Incline|weight_reps|weighted|Elbows in\n\nLean back",
		`3|<nil>|duration|bodyweight|<nil>`,
		`4|Neutral|weight_reps|assisted|Full hang`,
		`5|<nil>|weight_reps|weighted|Theirs`,
	}
	rows, err := db.Query(`SELECT id, name, tracking, load, notes FROM variations ORDER BY id`)
	if err != nil {
		t.Fatal(err)
	}
	got := []string{}
	for rows.Next() {
		var id int64
		var name, notes sql.NullString
		var tracking, load string
		if err := rows.Scan(&id, &name, &tracking, &load, &notes); err != nil {
			t.Fatal(err)
		}
		// s returns the text of n, or "<nil>" for NULL.
		s := func(n sql.NullString) string {
			if !n.Valid {
				return "<nil>"
			}
			return n.String
		}
		got = append(got, fmt.Sprintf("%d|%s|%s|%s|%s", id, s(name), tracking, load, s(notes)))
	}
	rows.Close()
	if !slices.Equal(got, want) {
		t.Errorf("variations:\n got %q\nwant %q", got, want)
	}

	// The columns are gone from exercises and the muscle-group tables.
	for _, tc := range [][2]string{{"exercises", "tracking"}, {"exercises", "load"}, {"exercises", "notes"},
		{"exercise_muscle_groups", "is_primary"}, {"variation_muscle_groups", "is_primary"}} {
		var n int
		if err := db.QueryRow(`SELECT count(*) FROM pragma_table_info(?) WHERE name = ?`, tc[0], tc[1]).Scan(&n); err != nil || n != 0 {
			t.Errorf("%s.%s still there (%d, %v)", tc[0], tc[1], n, err)
		}
	}

	// Incline keeps Shoulders as an extra; its duplicate Arms row is gone.
	// Effective groups are the exercise's plus the extras.
	if g := dumpRows(t, db, `SELECT variation_id, muscle_group_id FROM variation_muscle_groups`); len(g) != 1 || g[0] != "[]interface {}{2, 3}" {
		t.Errorf("variation extras = %v", g)
	}
	// eff returns the ids of the effective muscle groups of the variation vid,
	// in order.
	eff := func(vid int64) []int64 {
		rows, err := db.Query(`SELECT muscle_group_id FROM variation_effective_muscle_groups WHERE variation_id = ? ORDER BY 1`, vid)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		out := []int64{}
		for rows.Next() {
			var g int64
			rows.Scan(&g)
			out = append(out, g)
		}
		return out
	}
	if g := eff(2); !slices.Equal(g, []int64{1, 2, 3}) {
		t.Errorf("Incline effective = %v", g)
	}
	if g := eff(1); !slices.Equal(g, []int64{1, 2}) {
		t.Errorf("Standard effective = %v", g)
	}

	// The alias survives, with no variation yet.
	var vid sql.NullInt64
	if err := db.QueryRow(`SELECT variation_id FROM exercise_aliases WHERE id = 1`).Scan(&vid); err != nil || vid.Valid {
		t.Errorf("alias variation = %v, %v", vid, err)
	}

	// The store reads the migrated rows.
	curl, err := GetExercise(ctx, db, 1, 1)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(curl.GroupIDs, []int64{1, 2}) || len(curl.Variations) != 2 {
		t.Errorf("curl = %+v", curl)
	}
	plank, err := GetExercise(ctx, db, 1, 2)
	if err != nil || plank.Variations[0].Tracking != TrackingDuration || plank.Variations[0].Load != LoadBodyweight ||
		plank.Variations[0].Name != nil || plank.Variations[0].DisplayName != plank.Name {
		t.Errorf("plank = %+v, %v", plank, err)
	}

	// A NULL name is refused once there are two variations.
	wantFail(t, db, "second variation beside an unnamed one", `INSERT INTO variations (user_id, exercise_id, name) VALUES (1, 2, 'Side')`)
	wantFail(t, db, "unnamed second variation", `INSERT INTO variations (user_id, exercise_id) VALUES (1, 1)`)
	wantFail(t, db, "clear a name beside another", `UPDATE variations SET name = NULL WHERE id = 2`)
	wantFail(t, db, "same name ignoring case", `UPDATE variations SET name = 'INCLINE' WHERE id = 1`)
	// The store names the unnamed one in the same transaction.
	if v, err := CreateVariation(ctx, db, 1, 2, NewVariation{Name: "Side", ExistingName: "Front"}); err != nil || v.Tracking != TrackingDuration || v.Load != LoadBodyweight {
		t.Errorf("create beside an unnamed one = %+v, %v", v, err)
	}

	// Load lock and history checks hold.
	wantFail(t, db, "load of a variation with logged sets", `UPDATE variations SET load = 'weighted' WHERE id = 4`)
	weighted := LoadWeighted
	_, err = UpdateVariation(ctx, db, 1, 4, VariationPatch{Load: &weighted})
	wantRule(t, err, "load_locked")
	wantRule(t, DeleteExercise(ctx, db, 1, 3), "exercise_has_history")
	wantFail(t, db, "delete a variant with history", `DELETE FROM variants WHERE id = 1`)

	// Tenancy: user 2 sees only their own exercise.
	if _, err := GetExercise(ctx, db, 2, 1); !errors.Is(err, ErrNotFound) {
		t.Errorf("other user's exercise = %v", err)
	}
	if _, err := GetVariation(ctx, db, 2, 1); !errors.Is(err, ErrNotFound) {
		t.Errorf("other user's variation = %v", err)
	}
	if es, err := ListExercises(ctx, db, 2, ExerciseFilter{}); err != nil || len(es) != 1 || es[0].ID != 4 || es[0].Variations[0].Notes == nil || *es[0].Variations[0].Notes != "Theirs" {
		t.Errorf("user 2 exercises = %+v, %v", es, err)
	}
}
