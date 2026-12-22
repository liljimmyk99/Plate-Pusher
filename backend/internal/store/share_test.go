package store

import (
	"context"
	"io/fs"
	"path/filepath"
	"testing"
	"testing/fstest"

	"github.com/liljimmyk99/plate-pusher/backend/migrations"
)

// Migration 0011 rebuilds imports; the rows that point at it (workouts,
// import_created, import_edits) must survive and still point at it.
func TestMigration0011KeepsImportsAndWhatPointsAtThem(t *testing.T) {
	ctx := context.Background()
	db, err := Open(filepath.Join(t.TempDir(), "old.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	old := fstest.MapFS{}
	all, _ := fs.Glob(migrations.FS, "*.sql")
	for _, n := range all {
		if n == "0011_share_imports.sql" {
			continue
		}
		b, _ := fs.ReadFile(migrations.FS, n)
		old[n] = &fstest.MapFile{Data: b}
	}
	if err := migrate(ctx, db, old); err != nil {
		t.Fatal(err)
	}
	uid, err := AddUser(ctx, db, NewUser{Username: "ann", PasswordHash: "x", Role: "member"})
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`INSERT INTO imports (id, user_id, file_name, format, status, payload, workouts, routines_created, skipped_rows) VALUES (7, ?1, 'a.md', 'markdown', 'imported', '{"rows":[]}', 1, 1, 2)`,
		`INSERT INTO workouts (id, user_id, date, import_id) VALUES (3, ?1, '2026-01-02', 7)`,
		`INSERT INTO import_created (import_id, user_id, kind, ref_id) VALUES (7, ?1, 'routine', 9)`,
		`INSERT INTO import_edits (import_id, user_id, seq, action, rows_changed, rows) VALUES (7, ?1, 1, 'edit', 1, '[]')`,
	} {
		if _, err := db.ExecContext(ctx, q, uid); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	if err := Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	var name, payload string
	var wk, routines, skipped int
	if err := db.QueryRow(`SELECT file_name, payload, workouts, routines_created, skipped_rows FROM imports WHERE id = 7`).Scan(&name, &payload, &wk, &routines, &skipped); err != nil ||
		name != "a.md" || payload != `{"rows":[]}` || wk != 1 || routines != 1 || skipped != 2 {
		t.Fatalf("import = %q %q %d %d %d, %v", name, payload, wk, routines, skipped, err)
	}
	for table, want := range map[string]int{"workouts": 1, "import_created": 1, "import_edits": 1} {
		var n int
		db.QueryRow(`SELECT count(*) FROM ` + table + ` WHERE import_id = 7`).Scan(&n)
		if n != want {
			t.Fatalf("%s rows = %d, want %d", table, n, want)
		}
	}
	if _, err := db.Exec(`INSERT INTO imports (user_id, file_name, format) VALUES (?, 's', 'share')`, uid); err != nil {
		t.Fatalf("share format: %v", err)
	}
	if _, err := db.Exec(`INSERT INTO imports (user_id, file_name, format) VALUES (?, 's', 'nope')`, uid); err == nil {
		t.Fatal("an unknown format was accepted")
	}
	rows, err := db.Query(`PRAGMA foreign_key_check`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	if rows.Next() {
		t.Fatal("foreign key check failed after the migration")
	}
	// Deleting the import still cascades to what points at it.
	if _, err := db.Exec(`DELETE FROM imports WHERE id = 7`); err != nil {
		t.Fatal(err)
	}
	var left int
	db.QueryRow(`SELECT (SELECT count(*) FROM import_created) + (SELECT count(*) FROM import_edits)`).Scan(&left)
	if left != 0 {
		t.Fatalf("cascade left %d rows", left)
	}
}

func TestFormatsOfWeightsAndLabels(t *testing.T) {
	for w, want := range map[int64]string{13500: "135", 250: "2.5", 12525: "125.25", 0: "0"} {
		if got := fmtLb(w); got != want {
			t.Errorf("fmtLb(%d) = %q, want %q", w, got, want)
		}
	}
	for _, c := range []struct {
		load string
		w    int64
		want string
	}{{LoadWeighted, 15500, "@ 155"}, {LoadBodyweight, 0, "BW"}, {LoadBodyweight, 2500, "BW + 25"}, {LoadAssisted, 500, "Assist 5"}, {LoadAssisted, 0, "Unassisted"}} {
		if got := loadLabel(c.load, c.w); got != c.want {
			t.Errorf("loadLabel(%s, %d) = %q, want %q", c.load, c.w, got, c.want)
		}
	}
}

func TestSkipShareVariationsKeepsNamesWithAPipeApart(t *testing.T) {
	in := ShareImportInput{
		Share: ShareFile{Kind: ShareLibraryKind, Exercises: []ShareExercise{
			{Name: "A", Variations: []ShareVariation{{Name: ptr("B|")}}},
			{Name: "A|B", Variations: []ShareVariation{{}}},
		}},
		SkipVariations: []ShareVariationRef{{Exercise: "A|B"}},
	}
	if err := skipShareVariations(&in); err != nil {
		t.Fatal(err)
	}
	if left := in.Share.Exercises; len(left) != 1 || left[0].Name != "A" {
		t.Fatalf("exercises left = %+v", left)
	}
}
