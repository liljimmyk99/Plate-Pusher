package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"fmt"
	"sync/atomic"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// p64 returns the number p points to as text, or "nil".
func p64(p *int64) string {
	if p == nil {
		return "nil"
	}
	return fmt.Sprint(*p)
}

func TestProgressionWorkingWeightAndE1RMLimits(t *testing.T) {
	f := newAnalyticsFixture(t)
	f.workoutWith(t, "2026-11-02", done{f.bench, []NewSet{
		segs(reps(10000, 5)),  // e1RM 10000×35/30 = 11666 (truncated)
		segs(reps(12000, 13)), // heaviest, but 13 reps: no e1RM
		segs(reps(9000, 12)),  // 9000×42/30 = 12600, the best
		segs(reps(13000, 0)),  // 0 reps: no e1RM; the first segment still counts as weight
	}})
	f.workoutWith(t, "2026-11-09", done{f.bench, []NewSet{segs(reps(10000, 1))}}) // 1 rep: 10333
	p, err := GetVariantProgression(f.ctx, f.h.db, f.u, f.bench.ID)
	if err != nil {
		t.Fatal(err)
	}
	if p.LowerIsBetter || len(p.Points) != 2 {
		t.Fatalf("progression = %+v", p)
	}
	a, b := p.Points[0], p.Points[1]
	if a.Date != "2026-11-02" || p64(a.WorkingWeight) != "13000" || p64(a.E1RM) != "12600" || p64(a.TargetWeight) != "13500" || a.Seconds != nil {
		t.Fatalf("first = %+v ww=%s e1rm=%s", a, p64(a.WorkingWeight), p64(a.E1RM))
	}
	if p64(b.WorkingWeight) != "10000" || p64(b.E1RM) != "10333" {
		t.Fatalf("second = ww %s e1rm %s", p64(b.WorkingWeight), p64(b.E1RM))
	}
}

func TestProgressionAssistedBodyweightDuration(t *testing.T) {
	f := newAnalyticsFixture(t)
	f.workoutWith(t, "2026-11-02",
		done{f.pullup, []NewSet{segs(reps(5000, 8)), segs(reps(3500, 6))}},
		done{f.dips, []NewSet{segs(reps(0, 12)), segs(reps(2500, 8))}},
		done{f.plank, []NewSet{segs(secs(45)), segs(secs(70))}},
	)
	p, _ := GetVariantProgression(f.ctx, f.h.db, f.u, f.pullup.ID)
	if !p.LowerIsBetter || p64(p.Points[0].WorkingWeight) != "3500" || p.Points[0].E1RM != nil {
		t.Fatalf("assisted = %+v ww=%s", p, p64(p.Points[0].WorkingWeight))
	}
	p, _ = GetVariantProgression(f.ctx, f.h.db, f.u, f.dips.ID)
	// Bodyweight: added weight only; BW + 25 × 8 = 2500×38/30 = 3166.
	if p.LowerIsBetter || p64(p.Points[0].WorkingWeight) != "2500" || p64(p.Points[0].E1RM) != "3166" {
		t.Fatalf("bodyweight = ww %s e1rm %s", p64(p.Points[0].WorkingWeight), p64(p.Points[0].E1RM))
	}
	p, _ = GetVariantProgression(f.ctx, f.h.db, f.u, f.plank.ID)
	if p.Points[0].WorkingWeight != nil || p64(p.Points[0].Seconds) != "70" || p.Points[0].E1RM != nil || p64(p.Points[0].TargetSeconds) != "60" {
		t.Fatalf("duration = %+v", p.Points[0])
	}
}

func TestProgressionDropStepsAndTargetHistory(t *testing.T) {
	f := newAnalyticsFixture(t)
	dv := mustVariant(t, f.h, f.u, drop(f.std, domain.Step{Reps: 10, Weight: 6000}, domain.Step{Reps: 8, Weight: 5000}))
	before := snapshotLog(t, f.h)
	w1 := f.workoutWith(t, "2026-11-02", done{dv, []NewSet{segs(reps(6500, 10), reps(5500, 8)), segs(reps(6000, 9), reps(4000, 8))}})
	// Update the target from the prompt: the first set's steps.
	if _, err := DecideTarget(f.ctx, f.h.db, f.u, w1.ID, w1.Entries[0].ID, "update"); err != nil {
		t.Fatal(err)
	}
	f.workoutWith(t, "2026-11-09", done{dv, []NewSet{segs(reps(6500, 10), reps(5500, 8))}})
	if _, err := UpdateVariantTarget(f.ctx, f.h.db, f.u, dv.ID, TargetPatch{StepWeights: []int64{7000, 6000}}); err != nil {
		t.Fatal(err)
	}
	f.workoutWith(t, "2026-11-16", done{dv, []NewSet{segs(reps(7000, 10), reps(6000, 8))}})
	p, err := GetVariantProgression(f.ctx, f.h.db, f.u, dv.ID)
	if err != nil {
		t.Fatal(err)
	}
	got := ""
	for _, pt := range p.Points {
		got += fmt.Sprintf("%s %v target %v ww %s; ", pt.Date, pt.StepWeights, pt.TargetSteps, p64(pt.WorkingWeight))
	}
	want := "2026-11-02 [6500 5500] target [6000 5000] ww 6500; 2026-11-09 [6500 5500] target [6500 5500] ww 6500; 2026-11-16 [7000 6000] target [7000 6000] ww 7000; "
	if got != want {
		t.Fatalf("drop progression\n got %s\nwant %s", got, want)
	}
	// History is untouched by target changes (only the new workouts' sets exist).
	if snapshotLog(t, f.h) == before {
		t.Fatal("expected logged sets from the new workouts")
	}
	var n int
	if err := f.h.db.QueryRow(`SELECT count(*) FROM variant_targets WHERE variant_id = ?`, dv.ID).Scan(&n); err != nil || n != 3 {
		t.Fatalf("target history rows = %d, %v", n, err)
	}
}

func TestTargetChangesNeverTouchLoggedSets(t *testing.T) {
	f := newAnalyticsFixture(t)
	f.workoutWith(t, "2026-11-02", done{f.bench, []NewSet{segs(reps(14000, 10))}})
	before := snapshotLog(t, f.h)
	tw := int64(15000)
	if _, err := UpdateVariantTarget(f.ctx, f.h.db, f.u, f.bench.ID, TargetPatch{Weight: &tw}); err != nil {
		t.Fatal(err)
	}
	if snapshotLog(t, f.h) != before {
		t.Fatal("a target change wrote to the log")
	}
	p, _ := GetVariantProgression(f.ctx, f.h.db, f.u, f.bench.ID)
	if p64(p.Points[0].TargetWeight) != "13500" {
		t.Fatalf("a past workout's target moved: %s", p64(p.Points[0].TargetWeight))
	}
}

func TestExercisePageOverviewAndVariantStats(t *testing.T) {
	f := newAnalyticsFixture(t)
	// Two variants of Curl (f.v1 3x10 Standard, f.v2 3x12 Incline), 14 workouts of v1.
	for i := 0; i < 14; i++ {
		date := fmt.Sprintf("2026-%02d-%02d", 9+i/4, 1+(i%4)*7)
		f.workoutWith(t, date, done{f.v1, []NewSet{segs(reps(int64(5000+100*i), 10))}})
	}
	f.workoutWith(t, "2026-12-20", done{f.v2, []NewSet{segs(reps(2000, 12)), segs(reps(2200, 10))}})
	pg, err := GetExercisePage(f.ctx, f.h.db, f.u, f.curl.ID, "2026-12-17")
	if err != nil {
		t.Fatal(err)
	}
	ov := pg.Overview
	if ov.LastDone == nil || *ov.LastDone != "2026-12-20" || fmt.Sprint(ov.ThisWeek) != fmt.Sprint(ExerciseWeek{Start: "2026-12-14", Sets: 2, Reps: 22, Volume: 2000*12 + 2200*10}) {
		t.Fatalf("overview = %+v", ov)
	}
	// Each variation has its own est. 1RM series; 6300 × 40/30 = 8400 for the 14th v1 workout.
	std, inc := pg.VariationStats[f.std], pg.VariationStats[f.inc]
	if len(std.E1RMSeries) != 14 || std.E1RMSeries[13].E1RM != 8400 || p64(std.BestE1RM) != "8400" || *std.LastDone != "2026-12-08" {
		t.Fatalf("standard = %+v", std)
	}
	// 2000 × 42/30 = 2800; 2200 × 40/30 = 2933.
	if len(inc.E1RMSeries) != 1 || p64(inc.BestE1RM) != "2933" || *inc.LastDone != "2026-12-20" {
		t.Fatalf("incline = %+v", inc)
	}
	// A week with nothing done is zeros.
	if pg, _ = GetExercisePage(f.ctx, f.h.db, f.u, f.curl.ID, "2027-01-04"); fmt.Sprint(pg.Overview.ThisWeek) != fmt.Sprint(ExerciseWeek{Start: "2027-01-04"}) {
		t.Fatalf("empty week = %+v", pg.Overview.ThisWeek)
	}
	var reps int64
	for _, w := range ov.Weekly {
		reps += w.Reps
	}
	if reps != 14*10+22 {
		t.Fatalf("weekly reps = %d (%+v)", reps, ov.Weekly)
	}
	stats := map[int64]VariantStats{}
	for _, s := range pg.VariantStats {
		stats[s.VariantID] = s
	}
	s1, s2 := stats[f.v1.ID], stats[f.v2.ID]
	if p64(s1.BestWeight) != "6300" || len(s1.Trend) != 12 || s1.Trend[11].Value != 6300 || s1.Trend[0].Value != 5200 {
		t.Fatalf("v1 stats = best %s trend %+v", p64(s1.BestWeight), s1.Trend)
	}
	if p64(s2.BestWeight) != "2200" || len(s2.Trend) != 1 {
		t.Fatalf("v2 stats = %+v", s2)
	}
	// Superset variants of Curl are planned only: no stats.
	if _, ok := stats[f.ss.Members[0].Variant.ID]; ok || len(pg.VariantStats) != 2 {
		t.Fatalf("stats = %+v", pg.VariantStats)
	}
}

func TestVariantHistoryPages(t *testing.T) {
	f := newAnalyticsFixture(t)
	for i := 1; i <= 3; i++ {
		f.workoutWith(t, fmt.Sprintf("2026-11-0%d", i), done{f.bench, []NewSet{segs(reps(10000, 5)), segs(reps(10000, 4))}}, done{f.dips, []NewSet{segs(reps(0, 10))}})
	}
	p, err := GetVariantHistory(f.ctx, f.h.db, f.u, f.bench.ID, nil, 2)
	if err != nil || len(p.Items) != 2 || p.NextCursor == nil || p.Items[0].Date != "2026-11-03" || len(p.Items[0].Sets) != 2 {
		t.Fatalf("page 1 = %+v, %v", p, err)
	}
	for _, s := range p.Items[0].Sets {
		if s.VariantID != f.bench.ID {
			t.Fatal("another variant's sets are listed")
		}
	}
	p, err = GetVariantHistory(f.ctx, f.h.db, f.u, f.bench.ID, p.NextCursor, 2)
	if err != nil || len(p.Items) != 1 || p.NextCursor != nil || p.Items[0].Date != "2026-11-01" {
		t.Fatalf("page 2 = %+v, %v", p, err)
	}
	if _, err := GetVariantHistory(f.ctx, f.h.db, f.other, f.bench.ID, nil, 2); err != ErrNotFound {
		t.Fatalf("other user = %v", err)
	}
	if _, err := GetVariantProgression(f.ctx, f.h.db, f.other, f.bench.ID); err != ErrNotFound {
		t.Fatalf("other user progression = %v", err)
	}
}

// countingDriver counts the statements a *sql.DB prepares. Its connections
// expose only driver.Conn, so database/sql prepares every query.
type countingDriver struct {
	driver.Driver
	n *atomic.Int64
}

// Open opens a connection to the DSN name with the wrapped driver, and returns
// it wrapped so its statements are counted, or the driver's error.
func (d countingDriver) Open(name string) (driver.Conn, error) {
	c, err := d.Driver.Open(name)
	if err != nil {
		return nil, err
	}
	return countingConn{c, d.n}, nil
}

type countingConn struct {
	driver.Conn
	n *atomic.Int64
}

// Prepare counts one statement, then prepares q on the wrapped connection and
// returns its result.
func (c countingConn) Prepare(q string) (driver.Stmt, error) {
	c.n.Add(1)
	return c.Conn.Prepare(q)
}

func TestExercisePageQueryCountIsFlat(t *testing.T) {
	f := newAnalyticsFixture(t)
	var path string
	if err := f.h.db.QueryRow(`SELECT file FROM pragma_database_list WHERE name = 'main'`).Scan(&path); err != nil {
		t.Fatal(err)
	}
	var n atomic.Int64
	db := sql.OpenDB(driverConnector{countingDriver{f.h.db.Driver(), &n}, "file:" + path})
	t.Cleanup(func() { db.Close() })
	// count loads the exercise page once and returns how many statements it
	// prepared.
	count := func() int64 {
		t.Helper()
		n.Store(0)
		if _, err := GetExercisePage(f.ctx, db, f.u, f.curl.ID, "2026-11-25"); err != nil {
			t.Fatal(err)
		}
		return n.Load()
	}
	f.workoutWith(t, "2026-11-02", done{f.v1, []NewSet{segs(reps(5000, 10))}})
	few := count()
	for i := int64(0); i < 6; i++ {
		v := mustVariant(t, f.h, f.u, straight(f.inc, 3, 5+i, 2000))
		f.workoutWith(t, fmt.Sprintf("2026-11-%02d", 10+i), done{v, []NewSet{segs(reps(2000, 5+i))}})
	}
	if many := count(); few == 0 || many != few {
		t.Fatalf("queries: %d with 2 variants, %d with 8", few, many)
	}
}

// driverConnector opens a DSN with a driver (sql.OpenDB needs a Connector).
type driverConnector struct {
	d   driver.Driver
	dsn string
}

// Connect ignores its context and returns a new connection to the connector's
// DSN, or the driver's error.
func (c driverConnector) Connect(context.Context) (driver.Conn, error) { return c.d.Open(c.dsn) }

// Driver returns the connector's driver.
func (c driverConnector) Driver() driver.Driver { return c.d }
