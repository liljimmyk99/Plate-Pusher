package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/imports"
)

// snapshot dumps every table an import can touch, so a test can prove undo
// leaves the database as it was.
func snapshot(t *testing.T, db *sql.DB) string {
	t.Helper()
	var b strings.Builder
	for _, tbl := range []string{"exercises", "exercise_aliases", "exercise_muscle_groups", "variations", "variants", "variant_steps",
		"variant_targets", "supersets", "superset_members", "routines", "routine_items", "workouts", "workout_entries", "logged_sets", "set_segments"} {
		rows, err := db.Query(`SELECT * FROM ` + tbl + ` ORDER BY 1, 2`)
		if err != nil {
			t.Fatal(err)
		}
		cols, _ := rows.Columns()
		fmt.Fprintf(&b, "[%s]\n", tbl)
		for rows.Next() {
			vals := make([]any, len(cols))
			ptrs := make([]any, len(cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			if err := rows.Scan(ptrs...); err != nil {
				t.Fatal(err)
			}
			fmt.Fprintln(&b, vals...)
		}
		rows.Close()
	}
	return b.String()
}

func upload(t *testing.T, h *testDBHandle, u int64, md string) ImportStored {
	t.Helper()
	tbl, err := imports.ReadMarkdown([]byte(md))
	if err != nil {
		t.Fatal(err)
	}
	rec, err := CreateImport(context.Background(), h.db, u, "../notes/log.md", tbl)
	if err != nil {
		t.Fatal(err)
	}
	return rec
}

func nameByName(t *testing.T, names []ImportName, name string) ImportName {
	t.Helper()
	for _, n := range names {
		if n.Name == name {
			return n
		}
	}
	t.Fatalf("no name %q in %+v", name, names)
	return ImportName{}
}

const importFile = `| Date | Routine | Name | Amount | Weight | Notes |
|---|---|---|---|---|---|
| 2025-03-14 | Pull | Bench-Press | 3x10 | 135 | |
| 2025-03-14 | Pull | Cable Fly | 3x12 | 30 | slow |
| 2025-03-14 | Pull | Bicep Curl + Tricep Pushdown | 3x12 ; 3x10 | 30 ; 60 | |
| 2025-03-14 | Pull | Pull Up | 3x8 | | |
| 2025-03-15 | | Plank | 3x60s | | |
| 2025-03-15 | | Hammer Curl | 12>10>8 | 40>30>20 | |
| 2025-03-15 | | Dip | 3x8 | BW + 25 | |
| 2025-03-15 | | Nonsense | lots | 5 | |
`

type importFixture struct {
	h             *testDBHandle
	u             int64
	g             map[string]int64
	bench, pullup Exercise
	curlID        int64
}

func newImportFixture(t *testing.T) importFixture {
	t.Helper()
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	bench := mustExercise(t, h, u, NewExercise{Name: "Bench Press", PrimaryGroupID: g["Chest"]})
	pull := mustExercise(t, h, u, NewExercise{Name: "Pull Up", PrimaryGroupID: g["Back"], Load: LoadBodyweight})
	mustExercise(t, h, u, NewExercise{Name: "Bicep Curl", PrimaryGroupID: g["Arms"]})
	mustExercise(t, h, u, NewExercise{Name: "Tricep Pushdown", PrimaryGroupID: g["Arms"]})
	// An existing 3x10 bench variant with its own target load.
	if _, _, err := CreateVariant(ctx, h.db, u, straight(bench.Variations[0].ID, 3, 10, 11500)); err != nil {
		t.Fatal(err)
	}
	return importFixture{h: h, u: u, g: g, bench: bench, pullup: pull}
}

func allResolutions(f importFixture) []ImportResolution {
	return []ImportResolution{
		{Name: "Bench-Press", Action: ResolveSame, ExerciseID: &f.bench.ID},
		{Name: "Cable Fly", Action: ResolveNew, MuscleGroupID: ptr(f.g["Chest"])},
		{Name: "Plank", Action: ResolveNew, MuscleGroupID: ptr(f.g["Legs"])},
		{Name: "Hammer Curl", Action: ResolveNew, MuscleGroupID: ptr(f.g["Arms"]), VariationName: "Neutral grip"},
		{Name: "Dip", Action: ResolveNew, MuscleGroupID: ptr(f.g["Chest"])},
		{Name: "Nonsense", Action: ResolveNew, MuscleGroupID: ptr(f.g["Chest"])},
	}
}

func TestImportReviewMatchesNames(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	rec := upload(t, f.h, f.u, importFile)
	if rec.Status != ImportReview || rec.FileName != "log.md" || !rec.HasDates || len(rec.Rows) != 8 {
		t.Fatalf("rec = %+v", rec.ImportSummary)
	}
	names, err := ImportNames(ctx, f.h.db, f.u, rec.Rows)
	if err != nil {
		t.Fatal(err)
	}
	bp := nameByName(t, names, "Bench-Press")
	if bp.Kind != MatchSimilar || len(bp.Similar) != 1 || bp.Similar[0].ID != f.bench.ID || len(bp.Similar[0].Variations) != 1 {
		t.Fatalf("bench-press = %+v", bp)
	}
	if k := nameByName(t, names, "Pull Up").Kind; k != MatchExact {
		t.Fatalf("pull up = %s", k)
	}
	if k := nameByName(t, names, "Cable Fly").Kind; k != MatchNew {
		t.Fatalf("cable fly = %s", k)
	}
	if k := nameByName(t, names, "Bicep Curl").Kind; k != MatchExact {
		t.Fatalf("superset member = %s", k)
	}
	if p := nameByName(t, names, "Plank"); p.Tracking != TrackingDuration {
		t.Fatalf("plank = %+v", p)
	}
	if d := nameByName(t, names, "Dip"); d.Load != LoadBodyweight {
		t.Fatalf("dip = %+v", d)
	}
	for _, n := range names {
		if n.Name == "Nonsense" {
			t.Fatal("a problem row contributed a name")
		}
	}
}

func TestCommitIsBlockedUntilEveryNameIsAnswered(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	rec := upload(t, f.h, f.u, importFile)
	before := snapshot(t, f.h.db)
	_, err := CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{})
	wantRule(t, err, "import_decisions_pending")
	if len(asRuleDetails(err)) < 5 {
		t.Fatalf("details = %+v", asRuleDetails(err))
	}
	// Answer all but the similar name.
	rs := allResolutions(f)[1:]
	_, err = CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{Resolutions: rs})
	wantRule(t, err, "import_decisions_pending")
	if len(asRuleDetails(err)) != 1 || asRuleDetails(err)[0].Issue != "Bench-Press" {
		t.Fatalf("details = %+v", asRuleDetails(err))
	}
	if snapshot(t, f.h.db) != before {
		t.Fatal("a blocked commit wrote something")
	}
}

func TestCommitAndUndoLeaveTheDatabaseAsItWas(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	rec := upload(t, f.h, f.u, importFile)
	before := snapshot(t, f.h.db)

	sum, err := CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{Resolutions: allResolutions(f)})
	if err != nil {
		t.Fatal(err)
	}
	// 6 readable rows + the nonsense row skipped: 2 workouts (Pull on the 14th, empty on the 15th).
	if sum.Status != ImportImported || sum.Workouts != 2 || sum.Entries != 7 || sum.ProblemRows != 1 ||
		sum.ExercisesCreated != 4 || sum.AliasesCreated != 1 {
		t.Fatalf("summary = %+v", sum)
	}
	// The similar name became an alias, and later imports match it.
	again, _ := MatchNames(ctx, f.h.db, f.u, []string{"Bench-Press"})
	if again[0].Kind != MatchAlias || again[0].Exercise.ID != f.bench.ID {
		t.Fatalf("alias match = %+v", again[0])
	}
	// Existing targets are untouched; the 3x10 bench variant was reused.
	vs, _ := ListVariants(ctx, f.h.db, f.u, f.bench.ID, true)
	if len(vs) != 1 || *vs[0].TargetWeight != 11500 {
		t.Fatalf("bench variants = %+v", vs)
	}
	// Pull Up with a blank weight on a bodyweight exercise logged at 0 added weight.
	var n int
	f.h.db.QueryRow(`SELECT count(*) FROM logged_sets s JOIN variants v ON v.id = s.variant_id WHERE v.exercise_id = ?`, f.pullup.ID).Scan(&n)
	if n != 3 {
		t.Fatalf("pull up sets = %d", n)
	}
	// The superset exists once and has the two members.
	ss, _ := ListSupersets(ctx, f.h.db, f.u, true)
	if len(ss) != 1 || len(ss[0].Members) != 2 {
		t.Fatalf("supersets = %+v", ss)
	}
	var rounds int
	f.h.db.QueryRow(`SELECT count(*) FROM logged_sets WHERE round_number IS NOT NULL`).Scan(&rounds)
	if rounds != 6 {
		t.Fatalf("superset sets = %d", rounds)
	}
	// Workouts: finished, dated, routine name kept, tagged with the import.
	var routineName sql.NullString
	var finished string
	f.h.db.QueryRow(`SELECT routine_name, finished_at FROM workouts WHERE date = '2025-03-14' AND import_id = ?`, rec.ID).Scan(&routineName, &finished)
	if routineName.String != "Pull" || finished == "" {
		t.Fatalf("workout = %v %v", routineName, finished)
	}
	// Analytics-visible: a drop set with three segments in one set.
	var segs int
	f.h.db.QueryRow(`SELECT max(c) FROM (SELECT count(*) c FROM set_segments GROUP BY logged_set_id)`).Scan(&segs)
	if segs != 3 {
		t.Fatalf("segments = %d", segs)
	}

	// Committing twice is refused.
	_, err = CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{Resolutions: allResolutions(f)})
	wantRule(t, err, "import_not_in_review")
	if err := DeleteImport(ctx, f.h.db, f.u, rec.ID); err == nil {
		t.Fatal("deleted a committed import")
	} else {
		wantRule(t, err, "import_committed")
	}

	undone, err := UndoImport(ctx, f.h.db, f.u, rec.ID)
	if err != nil {
		t.Fatal(err)
	}
	if undone.Status != ImportUndone || undone.Workouts != 0 || undone.Sets != 0 {
		t.Fatalf("undone = %+v", undone)
	}
	if after := snapshot(t, f.h.db); after != before {
		t.Fatalf("undo left changes:\nBEFORE\n%s\nAFTER\n%s", before, after)
	}
	// A second undo is refused; the undone record can be removed.
	_, err = UndoImport(ctx, f.h.db, f.u, rec.ID)
	wantRule(t, err, "import_not_undoable")
	if err := DeleteImport(ctx, f.h.db, f.u, rec.ID); err != nil {
		t.Fatal(err)
	}
}

func TestUndoKeepsWhatLaterWorkUses(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	rec := upload(t, f.h, f.u, "| Name | Amount | Weight |\n|---|---|---|\n| Cable Fly | 3x12 | 30 |\n")
	sum, err := CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{Date: "2025-04-01", Routine: "Chest day",
		Resolutions: []ImportResolution{{Name: "Cable Fly", Action: ResolveNew, MuscleGroupID: ptr(f.g["Chest"])}}})
	if err != nil || sum.Workouts != 1 || sum.ExercisesCreated != 1 {
		t.Fatalf("%+v %v", sum, err)
	}
	// The user starts building on the imported exercise.
	ex, _ := ListExercises(ctx, f.h.db, f.u, ExerciseFilter{Query: "Cable Fly"})
	if _, _, err := CreateVariant(ctx, f.h.db, f.u, straight(ex[0].Variations[0].ID, 4, 8, 2000)); err != nil {
		t.Fatal(err)
	}
	if _, err := UndoImport(ctx, f.h.db, f.u, rec.ID); err != nil {
		t.Fatal(err)
	}
	// The workout and the imported variant are gone, but the exercise stays: it has a variant now.
	after, _ := ListExercises(ctx, f.h.db, f.u, ExerciseFilter{Query: "Cable Fly"})
	if len(after) != 1 {
		t.Fatalf("exercise removed although a later variant uses it")
	}
	vs, _ := ListVariants(ctx, f.h.db, f.u, after[0].ID, true)
	if len(vs) != 1 || vs[0].SchemeKey != "4x8" {
		t.Fatalf("variants = %+v", vs)
	}
}

func TestFileWithoutDatesNeedsADate(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	rec := upload(t, f.h, f.u, "| Name | Amount | Weight |\n|---|---|---|\n| Pull Up | 3x8 | BW |\n")
	if rec.HasDates {
		t.Fatal("HasDates")
	}
	_, err := CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{})
	wantInvalid(t, err)
	_, err = CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{Date: "yesterday"})
	wantInvalid(t, err)
	sum, err := CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{Date: "2025-04-01"})
	if err != nil || sum.Workouts != 1 || sum.Sets != 3 {
		t.Fatalf("%+v %v", sum, err)
	}
}

func TestRowsTheExerciseCannotHoldAreSkipped(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	// Bench Press is weighted: a blank weight is a problem; Plank on a weight × reps exercise mismatches tracking.
	rec := upload(t, f.h, f.u, `| Date | Name | Amount | Weight |
|---|---|---|---|
| 2025-04-01 | Bench Press | 3x10 | |
| 2025-04-01 | Bench Press | 3x60s | |
| 2025-04-01 | Bench Press | 3x10 | 135 |
| 2025-04-01 | Bicep Curl + Bicep Curl | 3x10 | 30 |
|  | Bench Press | 3x10 | 135 |
`)
	sum, err := CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{})
	if err != nil {
		t.Fatal(err)
	}
	if sum.Entries != 1 || sum.ProblemRows != 4 {
		t.Fatalf("%+v", sum)
	}
}

func TestImportResolutionsAreChecked(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	other := addTestUser(t, ctx, f.h, "two")
	og := groupIDs(t, f.h, other)
	foreign := mustExercise(t, f.h, other, NewExercise{Name: "Foreign", PrimaryGroupID: og["Legs"]})
	rec := upload(t, f.h, f.u, "| Date | Name | Amount | Weight |\n|---|---|---|---|\n| 2025-04-01 | Cable Fly | 3x10 | 30 |\n")
	for _, r := range []ImportResolution{
		{Name: "Cable Fly", Action: "maybe"},
		{Name: "Cable Fly", Action: ResolveSame},
		{Name: "Cable Fly", Action: ResolveSame, ExerciseID: &foreign.ID},
		{Name: "Cable Fly", Action: ResolveNew},
		{Name: "Cable Fly", Action: ResolveNew, MuscleGroupID: ptr(og["Legs"])},
	} {
		if _, err := CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{Resolutions: []ImportResolution{r}}); err == nil {
			t.Errorf("accepted %+v", r)
		}
	}
	// Another user can't read, commit or undo the import.
	if _, err := GetImport(ctx, f.h.db, other, rec.ID); err != ErrNotFound {
		t.Fatalf("get: %v", err)
	}
	if _, err := CommitImport(ctx, f.h.db, other, rec.ID, ImportCommit{}); err != ErrNotFound {
		t.Fatalf("commit: %v", err)
	}
	if _, err := UndoImport(ctx, f.h.db, other, rec.ID); err != ErrNotFound {
		t.Fatalf("undo: %v", err)
	}
	if err := DeleteImport(ctx, f.h.db, other, rec.ID); err != ErrNotFound {
		t.Fatalf("delete: %v", err)
	}
	if l, _ := ListImports(ctx, f.h.db, other); len(l) != 0 {
		t.Fatalf("list: %+v", l)
	}
	// Nothing was written by the failed attempts.
	var n int
	f.h.db.QueryRow(`SELECT count(*) FROM workouts`).Scan(&n)
	if n != 0 {
		t.Fatalf("workouts = %d", n)
	}
}

func TestMapToExistingExerciseAndVariation(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	incline, err := CreateVariation(ctx, f.h.db, f.u, f.bench.ID, "Incline")
	if err != nil {
		t.Fatal(err)
	}
	rec := upload(t, f.h, f.u, "| Date | Name | Amount | Weight |\n|---|---|---|---|\n| 2025-04-01 | Incline DB Thing | 3x10 | 50 |\n| 2025-04-01 | Bench Press | 3x5 | 200 |\n")
	sum, err := CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{Resolutions: []ImportResolution{
		{Name: "Incline DB Thing", Action: ResolveSame, ExerciseID: &f.bench.ID, VariationID: &incline.ID},
		{Name: "Bench Press", Action: ResolveSame, VariationName: "Flat"},
	}})
	if err != nil || sum.AliasesCreated != 1 {
		t.Fatalf("%+v %v", sum, err)
	}
	vs, _ := ListVariants(ctx, f.h.db, f.u, f.bench.ID, true)
	got := map[string]string{}
	for _, v := range vs {
		got[v.VariationName] = v.SchemeKey
	}
	if got["Incline"] != "3x10" || got["Flat"] != "3x5" || got["Standard"] != "3x10" {
		t.Fatalf("variants = %v", got)
	}
}

func asRuleDetails(err error) []ErrorDetail {
	if re, ok := err.(*RuleError); ok {
		return re.Details
	}
	return nil
}
