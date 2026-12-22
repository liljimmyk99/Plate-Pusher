package store

import (
	"context"
	"errors"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/imports"
)

// rowsOf returns the stored rows of the import id of the user in f. An error
// fails t.
func rowsOf(t *testing.T, f importFixture, id int64) []imports.Parsed {
	t.Helper()
	rec, err := GetImport(context.Background(), f.h.db, f.u, id)
	if err != nil {
		t.Fatal(err)
	}
	return rec.Rows
}

// count returns the single number that query, run with args on the database of
// f, selects. An error fails t.
func count(t *testing.T, f importFixture, query string, args ...any) int {
	t.Helper()
	var n int
	if err := f.h.db.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestBulkEditChangesOnlyTheSentFields(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	rec := upload(t, f.h, f.u, importFile)
	old := rec.Rows
	last := old[len(old)-1] // the "lots" row
	first := old[0]

	res, err := EditImportRows(ctx, f.h.db, f.u, rec.ID, []int{first.Row.Line, last.Row.Line, first.Row.Line},
		RowChanges{Amount: ptr("4x8")})
	if err != nil || res.Changed != 2 || res.StillWithProblems != 0 || !res.History.CanUndo || res.History.CanRedo {
		t.Fatalf("%+v %v", res, err)
	}
	rows := rowsOf(t, f, rec.ID)
	for i, was := range map[int]imports.Parsed{0: first, len(old) - 1: last} {
		got := rows[i]
		want := was.Row
		want.Amount = "4x8"
		if got.Row != want || got.Problem != "" || !got.Edited || got.Original == nil || *got.Original != was.Row {
			t.Fatalf("row %d = %+v", i, got)
		}
	}
	if rows[1].Edited || rows[1].Row != old[1].Row {
		t.Fatalf("untouched row = %+v", rows[1])
	}

	// "" clears a cell; setting what is already there changes nothing.
	res, err = EditImportRows(ctx, f.h.db, f.u, rec.ID, []int{rows[1].Row.Line}, RowChanges{Notes: ptr("")})
	if err != nil || res.Changed != 1 || rowsOf(t, f, rec.ID)[1].Row.Notes != "" {
		t.Fatalf("%+v %v", res, err)
	}
	res, err = EditImportRows(ctx, f.h.db, f.u, rec.ID, []int{first.Row.Line}, RowChanges{Amount: ptr(" 4x8 ")})
	if err != nil || res.Changed != 0 {
		t.Fatalf("no-op = %+v %v", res, err)
	}
	// Edited back to the file's cells is no longer edited.
	if _, err := EditImportRows(ctx, f.h.db, f.u, rec.ID, []int{first.Row.Line}, RowChanges{Amount: &first.Row.Amount}); err != nil {
		t.Fatal(err)
	}
	if got := rowsOf(t, f, rec.ID)[0]; got.Edited || got.Original != nil || got.Row != first.Row {
		t.Fatalf("back to the file = %+v", got)
	}

	_, err = EditImportRows(ctx, f.h.db, f.u, rec.ID, []int{999}, RowChanges{Amount: ptr("1x1")})
	wantInvalid(t, err)
	_, err = EditImportRows(ctx, f.h.db, f.u, rec.ID, nil, RowChanges{Amount: ptr("1x1")})
	wantInvalid(t, err)
	_, err = EditImportRows(ctx, f.h.db, f.u, rec.ID, []int{first.Row.Line}, RowChanges{})
	wantInvalid(t, err)
}

func TestUndatedAndPastedRowEdits(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	tbl, err := imports.ReadPasted("Name\tAmount\tWeight\nPull Up\t3x8\tBW\n")
	if err != nil {
		t.Fatal(err)
	}
	rec, err := CreateImport(ctx, f.h.db, f.u, "Pasted text", tbl)
	if err != nil {
		t.Fatal(err)
	}
	line := []int{rec.Rows[0].Row.Line}
	res, err := EditImportRows(ctx, f.h.db, f.u, rec.ID, line, RowChanges{Date: ptr("2025-01-01")})
	if err != nil || res.Changed != 0 || res.History.CanUndo {
		t.Fatalf("date on an undated import = %+v %v", res, err)
	}
	if _, err := EditImportRows(ctx, f.h.db, f.u, rec.ID, line,
		RowChanges{Date: ptr("2025-01-01"), Amount: ptr("12x10x8"), Weight: ptr("30>20>10")}); err != nil {
		t.Fatal(err)
	}
	got := rowsOf(t, f, rec.ID)[0]
	if got.Problem != "" || got.Row.Date != "" || got.Members[0].Style != imports.StyleDrop || len(got.Members[0].Sets) != 1 {
		t.Fatalf("pasted edit = %+v", got)
	}
	h, err := ImportEdits(ctx, f.h.db, f.u, rec.ID)
	if err != nil || len(h.Items) != 1 || len(h.Items[0].Fields) != 2 {
		t.Fatalf("history = %+v %v", h, err)
	}
}

func TestSkippedRowsLeaveNamesAndCommit(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	rec := upload(t, f.h, f.u, importFile)
	fly := rec.Rows[1].Row.Line
	res, err := SkipImportRows(ctx, f.h.db, f.u, rec.ID, []int{fly, rec.Rows[7].Row.Line})
	if err != nil || res.Changed != 2 || res.StillWithProblems != 0 {
		t.Fatalf("%+v %v", res, err)
	}
	if res, _ = SkipImportRows(ctx, f.h.db, f.u, rec.ID, []int{fly}); res.Changed != 0 {
		t.Fatalf("skip twice = %+v", res)
	}
	rec, _ = GetImport(ctx, f.h.db, f.u, rec.ID)
	names, err := ImportNames(ctx, f.h.db, f.u, rec.Rows)
	if err != nil || rec.SkippedRows != 2 {
		t.Fatal(rec.SkippedRows, err)
	}
	for _, n := range names {
		if n.Name == "Cable Fly" {
			t.Fatalf("a skipped row's name is still asked: %+v", names)
		}
	}
	// An edit keeps the row skipped; restore puts it back.
	if _, err := EditImportRows(ctx, f.h.db, f.u, rec.ID, []int{fly}, RowChanges{Weight: ptr("40")}); err != nil {
		t.Fatal(err)
	}
	if !rowsOf(t, f, rec.ID)[1].Skipped {
		t.Fatal("edit cleared the skip")
	}
	// Revert keeps the mark too.
	if _, err := RevertImportRows(ctx, f.h.db, f.u, rec.ID, []int{fly}); err != nil {
		t.Fatal(err)
	}
	if p := rowsOf(t, f, rec.ID)[1]; !p.Skipped || p.Edited || p.Row.Weight != "30" {
		t.Fatalf("reverted = %+v", p)
	}
	if res, err = RestoreImportRows(ctx, f.h.db, f.u, rec.ID, []int{fly}); err != nil || res.Changed != 1 {
		t.Fatalf("%+v %v", res, err)
	}
	if _, err := SkipImportRows(ctx, f.h.db, f.u, rec.ID, []int{fly}); err != nil {
		t.Fatal(err)
	}

	// Cable Fly needs no answer, and isn't imported or counted as a problem.
	var res2 []ImportResolution
	for _, r := range allResolutions(f) {
		if r.Name != "Cable Fly" && r.Name != "Nonsense" {
			res2 = append(res2, r)
		}
	}
	sum, err := CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{Resolutions: res2})
	if err != nil || sum.Entries != 6 || sum.ProblemRows != 0 || sum.SkippedRows != 2 {
		t.Fatalf("%+v %v", sum, err)
	}
	if n := count(t, f, `SELECT count(*) FROM exercises WHERE name = 'Cable Fly'`); n != 0 {
		t.Fatal("skipped row's exercise was created")
	}
	if n := count(t, f, `SELECT count(*) FROM import_edits`); n != 0 {
		t.Fatalf("history kept after commit: %d", n)
	}
	wantRule(t, errOf(SkipImportRows(ctx, f.h.db, f.u, rec.ID, []int{fly})), "import_not_in_review")
	wantRule(t, errOf(UndoImportEdit(ctx, f.h.db, f.u, rec.ID)), "import_not_in_review")
	_, err = ImportEdits(ctx, f.h.db, f.u, rec.ID)
	wantRule(t, err, "import_not_in_review")
}

// errOf returns err and drops the result, so an edit call can be checked in one
// expression.
func errOf(_ EditResult, err error) error { return err }

func TestUndoAndRedo(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	rec := upload(t, f.h, f.u, importFile)
	line := []int{rec.Rows[0].Row.Line}
	// weight returns the Weight cell of the import's first row, as stored now.
	weight := func() string { return rowsOf(t, f, rec.ID)[0].Row.Weight }

	wantInvalid(t, errOf(UndoImportEdit(ctx, f.h.db, f.u, rec.ID)))
	wantInvalid(t, errOf(RedoImportEdit(ctx, f.h.db, f.u, rec.ID)))
	for _, w := range []string{"140", "150"} {
		if _, err := EditImportRows(ctx, f.h.db, f.u, rec.ID, line, RowChanges{Weight: &w}); err != nil {
			t.Fatal(err)
		}
	}
	res, err := UndoImportEdit(ctx, f.h.db, f.u, rec.ID)
	if err != nil || res.Changed != 1 || weight() != "140" || !res.History.CanUndo || !res.History.CanRedo {
		t.Fatalf("%+v %v %s", res, err, weight())
	}
	if res, err = RedoImportEdit(ctx, f.h.db, f.u, rec.ID); err != nil || weight() != "150" || res.History.CanRedo {
		t.Fatalf("%+v %v %s", res, err, weight())
	}
	// Only the last undone step can be redone.
	for range 2 {
		if _, err := UndoImportEdit(ctx, f.h.db, f.u, rec.ID); err != nil {
			t.Fatal(err)
		}
	}
	if p := rowsOf(t, f, rec.ID)[0]; p.Edited || p.Row != rec.Rows[0].Row {
		t.Fatalf("all undone = %+v", p)
	}
	if res, err = RedoImportEdit(ctx, f.h.db, f.u, rec.ID); err != nil || weight() != "140" || res.History.CanRedo {
		t.Fatalf("%+v %v %s", res, err, weight())
	}
	// A new action drops the redo step; skip can be undone too.
	if _, err := UndoImportEdit(ctx, f.h.db, f.u, rec.ID); err != nil {
		t.Fatal(err)
	}
	if res, err = SkipImportRows(ctx, f.h.db, f.u, rec.ID, line); err != nil || res.History.CanRedo {
		t.Fatalf("%+v %v", res, err)
	}
	if _, err := UndoImportEdit(ctx, f.h.db, f.u, rec.ID); err != nil {
		t.Fatal(err)
	}
	if got, _ := GetImport(ctx, f.h.db, f.u, rec.ID); got.Rows[0].Skipped || got.SkippedRows != 0 {
		t.Fatalf("skip not undone: %+v", got.Rows[0])
	}
	// Cancelling takes the history with it.
	if err := DeleteImport(ctx, f.h.db, f.u, rec.ID); err != nil {
		t.Fatal(err)
	}
	if n := count(t, f, `SELECT count(*) FROM import_edits`); n != 0 {
		t.Fatalf("history kept: %d", n)
	}
}

func TestHistoryLimits(t *testing.T) {
	steps, snaps := maxEditSteps, maxEditSnapshots
	t.Cleanup(func() { maxEditSteps, maxEditSnapshots = steps, snaps })
	if steps != 100 || snaps != 200_000 {
		t.Fatalf("limits = %d, %d", steps, snaps)
	}
	maxEditSteps, maxEditSnapshots = 3, 5

	ctx := context.Background()
	f := newImportFixture(t)
	rec := upload(t, f.h, f.u, importFile)
	lines := []int{}
	for _, p := range rec.Rows {
		lines = append(lines, p.Row.Line)
	}
	// history fails the test unless the import has want edit steps and its
	// trimmed flag equals trimmed.
	history := func(want int, trimmed bool) {
		t.Helper()
		h, err := ImportEdits(ctx, f.h.db, f.u, rec.ID)
		if err != nil || len(h.Items) != want || h.Trimmed != trimmed {
			t.Fatalf("history = %+v %v", h, err)
		}
	}
	// act skips the first n rows of the import in one step, or restores them
	// when skip is false.
	act := func(n int, skip bool) {
		t.Helper()
		run := RestoreImportRows
		if skip {
			run = SkipImportRows
		}
		if _, err := run(ctx, f.h.db, f.u, rec.ID, lines[:n]); err != nil {
			t.Fatal(err)
		}
	}
	for i := range 3 {
		act(1, i%2 == 0)
	}
	history(3, false)
	act(1, false)
	history(3, true) // the step cap
	act(3, true)
	history(3, true) // 3 + 1 + 1 snapshots
	act(3, false)
	history(1, true) // 3 + 3 is over the snapshot cap
}

func TestRowEditsAreScopedToTheUser(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	rec := upload(t, f.h, f.u, importFile)
	other := addTestUser(t, ctx, f.h, "two")
	line := []int{rec.Rows[0].Row.Line}
	if _, err := SkipImportRows(ctx, f.h.db, f.u, rec.ID, line); err != nil {
		t.Fatal(err)
	}
	for name, err := range map[string]error{
		"edit":    errOf(EditImportRows(ctx, f.h.db, other, rec.ID, line, RowChanges{Weight: ptr("1")})),
		"skip":    errOf(SkipImportRows(ctx, f.h.db, other, rec.ID, line)),
		"restore": errOf(RestoreImportRows(ctx, f.h.db, other, rec.ID, line)),
		"revert":  errOf(RevertImportRows(ctx, f.h.db, other, rec.ID, line)),
		"undo":    errOf(UndoImportEdit(ctx, f.h.db, other, rec.ID)),
		"redo":    errOf(RedoImportEdit(ctx, f.h.db, other, rec.ID)),
	} {
		if !errors.Is(err, ErrNotFound) {
			t.Fatalf("%s = %v", name, err)
		}
	}
	if _, err := ImportEdits(ctx, f.h.db, other, rec.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if h, err := ImportHistoryState(ctx, f.h.db, other, rec.ID); err != nil || h.CanUndo {
		t.Fatalf("%+v %v", h, err)
	}
}

func TestEditThatGrowsTheImportTooLargeIsRefused(t *testing.T) {
	was := maxEditedPayload
	t.Cleanup(func() { maxEditedPayload = was })
	ctx := context.Background()
	f := newImportFixture(t)
	rec := upload(t, f.h, f.u, importFile)
	maxEditedPayload = 1
	_, err := EditImportRows(ctx, f.h.db, f.u, rec.ID, []int{rec.Rows[0].Row.Line}, RowChanges{Amount: ptr("9x9")})
	var re *RuleError
	if !errors.As(err, &re) || re.Code != "import_too_large" {
		t.Fatalf("err = %v", err)
	}
	if got := rowsOf(t, f, rec.ID)[0]; got.Edited {
		t.Fatalf("row was changed: %+v", got)
	}
}
