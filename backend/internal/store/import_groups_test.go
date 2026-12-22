package store

import (
	"context"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/imports"
)

// groupsFixture: Bicep Curl with two named variations (Standing, Seated) and
// a Row with one unnamed variation.
type groupsFixture struct {
	ctx              context.Context
	h                *testDBHandle
	u                int64
	g                map[string]int64
	curl, row        Exercise
	standing, seated int64
}

// newGroupsFixture returns the fixture on a new database with one user. A setup
// error fails t.
func newGroupsFixture(t *testing.T) groupsFixture {
	t.Helper()
	f := groupsFixture{ctx: context.Background(), h: newTestDBHandle(t)}
	f.u = addTestUser(t, f.ctx, f.h, "one")
	f.g = groupIDs(t, f.h, f.u)
	f.curl = mustExercise(t, f.h, f.u, NewExercise{Name: "Bicep Curl", GroupIDs: []int64{f.g["Arms"]}})
	seated, err := CreateVariation(f.ctx, f.h.db, f.u, f.curl.ID, NewVariation{Name: "Seated", ExistingName: "Standing"})
	if err != nil {
		t.Fatal(err)
	}
	f.standing, f.seated = f.curl.Variations[0].ID, seated.ID
	f.row = mustExercise(t, f.h, f.u, NewExercise{Name: "Row", GroupIDs: []int64{f.g["Back"]}})
	return f
}

// variationsLogged returns the variation id of every logged set of the import
// importID, in log order. A query error fails t.
func (f groupsFixture) variationsLogged(t *testing.T, importID int64) []int64 {
	t.Helper()
	rows, err := f.h.db.Query(`SELECT v.variation_id FROM logged_sets s JOIN workout_entries e ON e.id = s.entry_id
		JOIN workouts w ON w.id = e.workout_id JOIN variants v ON v.id = s.variant_id
		WHERE w.import_id = ? ORDER BY w.date, e.position, s.set_number`, importID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []int64
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		out = append(out, id)
	}
	return out
}

func TestDisplayNamesMatchInEitherWordOrder(t *testing.T) {
	f := newGroupsFixture(t)
	ms, err := MatchNames(f.ctx, f.h.db, f.u, []string{"Bicep Curl Seated", "seated  bicep curl", "Bicep Curl · Seated", "Standing Bicep Curl", "Bicep Curl", "Row"})
	if err != nil {
		t.Fatal(err)
	}
	want := []*int64{&f.seated, &f.seated, &f.seated, &f.standing, nil, nil}
	for i, w := range want {
		m := ms[i]
		if m.Kind != MatchExact || m.Exercise == nil || (w == nil) != (m.Exercise.VariationID == nil) || (w != nil && *w != *m.Exercise.VariationID) {
			t.Fatalf("%q = %+v %+v", m.Name, m, m.Exercise)
		}
	}

	rec := upload(t, f.h, f.u, "| Date | Name | Amount | Weight |\n|---|---|---|---|\n| 2025-03-14 | Seated Bicep Curl | 1x10 | 30 |\n| 2025-03-14 | Bicep Curl Standing | 1x10 | 35 |\n| 2025-03-14 | Row | 1x10 | 95 |\n")
	names, err := ImportNames(f.ctx, f.h.db, f.u, rec.Rows)
	if err != nil {
		t.Fatal(err)
	}
	// The picked variation is reported; Row's only variation is too.
	if names[0].Exercise.Variation.ID != f.seated || names[1].Exercise.Variation.ID != f.standing || names[2].Exercise.Variation.ID != f.row.Variations[0].ID {
		t.Fatalf("names = %+v", names)
	}
	if _, err := CommitImport(f.ctx, f.h.db, f.u, rec.ID, ImportCommit{}); err != nil {
		t.Fatal(err)
	}
	got := f.variationsLogged(t, rec.ID)
	if len(got) != 3 || got[0] != f.seated || got[1] != f.standing || got[2] != f.row.Variations[0].ID {
		t.Fatalf("logged on %v", got)
	}
}

func TestAliasWithAVariationMatchesTheNextImport(t *testing.T) {
	f := newGroupsFixture(t)
	file := "| Date | Name | Amount | Weight |\n|---|---|---|---|\n| 2025-03-14 | Chair Curl | 1x10 | 30 |\n"
	rec := upload(t, f.h, f.u, file)
	// The variation must be one of the exercise's.
	_, err := CommitImport(f.ctx, f.h.db, f.u, rec.ID, ImportCommit{Resolutions: []ImportResolution{
		{Name: "Chair Curl", Action: ResolveSame, ExerciseID: &f.curl.ID, VariationID: &f.row.Variations[0].ID}}})
	wantInvalid(t, err)
	if _, err := CommitImport(f.ctx, f.h.db, f.u, rec.ID, ImportCommit{Resolutions: []ImportResolution{
		{Name: "Chair Curl", Action: ResolveSame, ExerciseID: &f.curl.ID, VariationID: &f.seated}}}); err != nil {
		t.Fatal(err)
	}
	var aliasVar int64
	if err := f.h.db.QueryRow(`SELECT variation_id FROM exercise_aliases WHERE alias = 'Chair Curl'`).Scan(&aliasVar); err != nil || aliasVar != f.seated {
		t.Fatalf("alias variation = %d err=%v", aliasVar, err)
	}
	// Next time no answer is needed, and the rows go to Seated.
	next := upload(t, f.h, f.u, file)
	names, err := ImportNames(f.ctx, f.h.db, f.u, next.Rows)
	if err != nil || names[0].Kind != MatchAlias || names[0].Exercise.Variation.ID != f.seated {
		t.Fatalf("names = %+v err=%v", names, err)
	}
	if _, err := CommitImport(f.ctx, f.h.db, f.u, next.ID, ImportCommit{}); err != nil {
		t.Fatal(err)
	}
	if got := f.variationsLogged(t, next.ID); len(got) != 1 || got[0] != f.seated {
		t.Fatalf("logged on %v", got)
	}
}

func TestImportNewVariationNamesTheUnnamedOne(t *testing.T) {
	f := newGroupsFixture(t)
	rec := upload(t, f.h, f.u, "| Date | Name | Amount | Weight |\n|---|---|---|---|\n| 2025-03-14 | Row | 3x8 | 5 pound assist |\n| 2025-03-14 | Chin Up | 3x8 | 10 pound assist |\n")
	// res returns the answers for this file: Row is the existing exercise with a
	// variation "Machine", its unnamed variation taking the name existing, and
	// Chin Up is new in Back and Arms.
	res := func(existing string) []ImportResolution {
		return []ImportResolution{
			{Name: "Row", Action: ResolveSame, VariationName: "Machine", ExistingVariationName: existing},
			{Name: "Chin Up", Action: ResolveNew, MuscleGroupIDs: []int64{f.g["Back"], f.g["Arms"]}},
		}
	}
	_, err := CommitImport(f.ctx, f.h.db, f.u, rec.ID, ImportCommit{Resolutions: res("")})
	wantRule(t, err, "variation_name_required")
	if _, err := CommitImport(f.ctx, f.h.db, f.u, rec.ID, ImportCommit{Resolutions: res("Barbell")}); err != nil {
		t.Fatal(err)
	}
	row, _ := GetExercise(f.ctx, f.h.db, f.u, f.row.ID)
	if len(row.Variations) != 2 || *row.Variations[0].Name != "Barbell" || *row.Variations[1].Name != "Machine" ||
		row.Variations[0].Load != LoadWeighted || row.Variations[1].Load != LoadAssisted {
		t.Fatalf("row = %+v", row.Variations)
	}
	// "N pound assist" makes the new exercise's variation assisted, with every group.
	ms, _ := MatchNames(f.ctx, f.h.db, f.u, []string{"Chin Up"})
	chin, _ := GetExercise(f.ctx, f.h.db, f.u, ms[0].Exercise.ID)
	if chin.Variations[0].Name != nil || chin.Variations[0].Load != LoadAssisted || len(chin.GroupIDs) != 2 {
		t.Fatalf("chin = %+v", chin)
	}
	if got := f.variationsLogged(t, rec.ID); len(got) != 6 || got[0] != row.Variations[1].ID {
		t.Fatalf("logged on %v", got)
	}
}

func TestCSVExportReimportsToTheSameVariations(t *testing.T) {
	f := newGroupsFixture(t)
	rec := upload(t, f.h, f.u, "| Date | Name | Amount | Weight |\n|---|---|---|---|\n| 2025-03-14 | Seated Bicep Curl | 2x10 | 30 |\n| 2025-03-14 | Bicep Curl Standing | 1x10 | 35 |\n| 2025-03-14 | Row | 1x10 | 95 |\n")
	if _, err := CommitImport(f.ctx, f.h.db, f.u, rec.ID, ImportCommit{}); err != nil {
		t.Fatal(err)
	}
	csv := exportCSV(t, f.h.db, f.u, "", "")
	tbl, err := imports.ReadCSV(csv)
	if err != nil {
		t.Fatal(err)
	}
	// Display names are written, and match without any answer.
	if tbl.Rows[0].Name != "Bicep Curl · Seated" || tbl.Rows[2].Name != "Row" {
		t.Fatalf("rows = %+v", tbl.Rows)
	}
	again, err := CreateImport(f.ctx, f.h.db, f.u, "export.csv", tbl)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := CommitImport(f.ctx, f.h.db, f.u, again.ID, ImportCommit{}); err != nil {
		t.Fatal(err)
	}
	a, b := f.variationsLogged(t, rec.ID), f.variationsLogged(t, again.ID)
	if len(a) != 4 || len(a) != len(b) {
		t.Fatalf("%v vs %v", a, b)
	}
	for i := range a {
		if a[i] != b[i] {
			t.Fatalf("%v vs %v", a, b)
		}
	}
}
