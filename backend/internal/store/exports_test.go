package store

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"sort"
	"strings"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/imports"
)

// dumpLog returns a canonical, id-free view of the finished log of userID in db:
// one line per segment with the date, routine, entry position, whether it has
// notes, exercise name, set, round, and the segment's position, weight, reps and
// seconds. An error fails t.
func dumpLog(t *testing.T, db *sql.DB, userID int64) []string {
	t.Helper()
	rows, err := db.Query(`
		SELECT w.date, coalesce(w.routine_name, ''), e.position, e.notes IS NOT NULL, ex.name, s.set_number, coalesce(s.round_number, 0), g.position, g.weight, coalesce(g.reps, -1), coalesce(g.seconds, -1)
		  FROM workouts w JOIN workout_entries e ON e.workout_id = w.id
		  JOIN logged_sets s ON s.entry_id = e.id JOIN set_segments g ON g.logged_set_id = s.id
		  JOIN variants v ON v.id = s.variant_id JOIN exercises ex ON ex.id = v.exercise_id
		 WHERE w.user_id = ? ORDER BY w.date, w.id, e.position, ex.name, s.set_number, g.position`, userID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var date, routine, name string
		var pos, set, round, seg, weight, reps, secs int64
		var hasNotes bool
		if err := rows.Scan(&date, &routine, &pos, &hasNotes, &name, &set, &round, &seg, &weight, &reps, &secs); err != nil {
			t.Fatal(err)
		}
		out = append(out, fmt.Sprintf("%s|%s|%d|%v|%s|%d|%d|%d|%d|%d|%d", date, routine, pos, hasNotes, name, set, round, seg, weight, reps, secs))
	}
	return out
}

// exportCSV returns the workout log of userID in db as CSV, for the dates from
// and to and those between them. An error fails t.
func exportCSV(t *testing.T, db *sql.DB, userID int64, from, to string) []byte {
	t.Helper()
	var buf bytes.Buffer
	w, err := imports.NewCSVWriter(&buf)
	if err != nil {
		t.Fatal(err)
	}
	if err := StreamExportEntries(context.Background(), db, userID, from, to, w.Write); err != nil {
		t.Fatal(err)
	}
	if err := w.Flush(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

const roundTripFile = `| Date | Routine | Name | Amount | Weight | Notes |
|---|---|---|---|---|---|
| 2025-03-14 | Pull | Row | 3x10 | 95 | |
| 2025-03-14 | Pull | Squat | 3x5 | 85/75/65 | heavy |
| 2025-03-14 | Pull | Fly | 15x12x12 | 40 | |
| 2025-03-14 | Pull | Pull Up | 3x8 | BW + 25 | |
| 2025-03-14 | Pull | Assisted Dip | 3x8 | 5 pound assist | |
| 2025-03-15 | | Curl | 12>10>8 | 40>30>20 | |
| 2025-03-15 | | Plank | 3x60s | | |
| 2025-03-15 | | Hammer Curl + Pushdown | 3x12 ; 3x10 | 25.5 ; 60 | |
| 2025-03-15 | | Cable Fly | 2x15 | 30 | |
`

func TestCSVExportImportsBackToTheSameSets(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	a := addTestUser(t, ctx, h, "one")
	b := addTestUser(t, ctx, h, "two")
	ga, gb := groupIDs(t, h, a), groupIDs(t, h, b)
	names := []string{"Row", "Squat", "Fly", "Pull Up", "Assisted Dip", "Curl", "Plank", "Hammer Curl", "Pushdown", "Cable Fly"}
	// resFor returns resolutions that create every one of names as a new
	// exercise in the Chest group, whose id is looked up in g.
	resFor := func(g map[string]int64) []ImportResolution {
		var rs []ImportResolution
		for _, n := range names {
			rs = append(rs, ImportResolution{Name: n, Action: ResolveNew, MuscleGroupIDs: []int64{g["Chest"]}})
		}
		return rs
	}
	rec := upload(t, h, a, roundTripFile)
	if _, err := CommitImport(ctx, h.db, a, rec.ID, ImportCommit{Resolutions: resFor(ga)}); err != nil {
		t.Fatal(err)
	}
	original := dumpLog(t, h.db, a)
	if len(original) == 0 {
		t.Fatal("nothing imported")
	}
	before := snapshot(t, h.db)

	csv := exportCSV(t, h.db, a, "", "")
	if snapshot(t, h.db) != before {
		t.Fatal("an export changed data")
	}
	lines := strings.Split(strings.TrimSpace(string(csv)), "\n")
	if lines[0] != "Date,Routine,Name,Amount,Weight,Notes" {
		t.Fatalf("header = %q", lines[0])
	}

	tbl, err := imports.ReadCSV(csv)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range imports.ParseRows(tbl.Rows) {
		if p.Problem != "" {
			t.Fatalf("exported row doesn't parse: %s (%+v)", p.Problem, p.Row)
		}
	}
	rec2, err := CreateImport(ctx, h.db, b, "export.csv", tbl)
	if err != nil {
		t.Fatal(err)
	}
	sum, err := CommitImport(ctx, h.db, b, rec2.ID, ImportCommit{Resolutions: resFor(gb)})
	if err != nil {
		t.Fatal(err)
	}
	if sum.ProblemRows != 0 {
		t.Fatalf("problems on re-import: %+v", sum)
	}
	again := dumpLog(t, h.db, b)
	// flat returns the lines ls of dumpLog cut down to date, routine, name, set,
	// segment position, weight and reps, and sorted, to compare them as a
	// multiset.
	flat := func(ls []string) []string {
		out := make([]string, len(ls))
		for i, l := range ls {
			f := strings.Split(l, "|")
			out[i] = strings.Join([]string{f[0], f[1], f[4], f[7], f[8], f[9], f[10]}, "|")
		}
		sort.Strings(out)
		return out
	}
	if a, b := flat(original), flat(again); strings.Join(a, "\n") != strings.Join(b, "\n") {
		t.Fatalf("round trip differs:\nORIGINAL\n%s\nAGAIN\n%s", strings.Join(a, "\n"), strings.Join(b, "\n"))
	}
	// Every row stays one entry, supersets included.
	var entriesA, entriesB int
	h.db.QueryRow(`SELECT count(*) FROM workout_entries WHERE user_id = ?`, a).Scan(&entriesA)
	h.db.QueryRow(`SELECT count(*) FROM workout_entries WHERE user_id = ?`, b).Scan(&entriesB)
	if entriesA != entriesB {
		t.Fatalf("entries: %d → %d", entriesA, entriesB)
	}
	if a, b := strings.Join(original, "\n"), strings.Join(again, "\n"); a != b {
		t.Fatalf("round trip differs in structure (entry positions, rounds, notes):\n%s\n---\n%s", a, b)
	}
}

func TestCSVExportDateRangeAndScope(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	a := addTestUser(t, ctx, h, "one")
	b := addTestUser(t, ctx, h, "two")
	g := groupIDs(t, h, a)
	rec := upload(t, h, a, roundTripFile)
	var rs []ImportResolution
	for _, n := range []string{"Row", "Squat", "Fly", "Pull Up", "Assisted Dip", "Curl", "Plank", "Hammer Curl", "Pushdown", "Cable Fly"} {
		rs = append(rs, ImportResolution{Name: n, Action: ResolveNew, MuscleGroupIDs: []int64{g["Chest"]}})
	}
	if _, err := CommitImport(ctx, h.db, a, rec.ID, ImportCommit{Resolutions: rs}); err != nil {
		t.Fatal(err)
	}
	// only returns the date of each data row in csv, in order.
	only := func(csv []byte) []string {
		var dates []string
		for _, l := range strings.Split(strings.TrimSpace(string(csv)), "\n")[1:] {
			dates = append(dates, l[:10])
		}
		return dates
	}
	if d := only(exportCSV(t, h.db, a, "2025-03-15", "")); len(d) != 4 || d[0] != "2025-03-15" {
		t.Fatalf("from: %v", d)
	}
	if d := only(exportCSV(t, h.db, a, "", "2025-03-14")); len(d) != 5 || d[4] != "2025-03-14" {
		t.Fatalf("to: %v", d)
	}
	if d := only(exportCSV(t, h.db, a, "2025-03-14", "2025-03-14")); len(d) != 5 {
		t.Fatalf("both: %v", d)
	}
	if d := only(exportCSV(t, h.db, a, "2030-01-01", "")); len(d) != 0 {
		t.Fatalf("empty range: %v", d)
	}
	// Another user's export holds none of it; an unfinished workout isn't exported.
	if d := only(exportCSV(t, h.db, b, "", "")); len(d) != 0 {
		t.Fatalf("tenancy: %v", d)
	}
	h.db.Exec(`UPDATE workouts SET finished_at = NULL WHERE date = '2025-03-14'`)
	if d := only(exportCSV(t, h.db, a, "", "")); len(d) != 4 || d[0] != "2025-03-15" {
		t.Fatalf("unfinished: %v", d)
	}
}

func TestExportLog(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	v := addTestUser(t, ctx, h, "two")
	if c, j, err := LastExports(ctx, h.db, u); err != nil || c != nil || j != nil {
		t.Fatalf("fresh: %v %v %v", c, j, err)
	}
	if err := RecordExport(ctx, h.db, u, ExportWorkoutsCSV); err != nil {
		t.Fatal(err)
	}
	if err := RecordExport(ctx, h.db, u, ExportWorkoutsCSV); err != nil {
		t.Fatal(err)
	}
	c, j, _ := LastExports(ctx, h.db, u)
	if c == nil || j != nil {
		t.Fatalf("%v %v", c, j)
	}
	if c2, _, _ := LastExports(ctx, h.db, v); c2 != nil {
		t.Fatal("another user's export time shown")
	}
}
