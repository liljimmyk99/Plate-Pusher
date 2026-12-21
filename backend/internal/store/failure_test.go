package store

import (
	"context"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
	"github.com/liljimmyk99/plate-pusher/backend/migrations"
)

func TestSetsToFailure(t *testing.T) {
	f := newAnalyticsFixture(t)
	bench, err := GetVariant(f.ctx, f.h.db, f.u, f.bench.ID)
	if err != nil {
		t.Fatal(err)
	}
	// 3 × Failure is its own variant, separate from 3 × 10.
	w := int64(13500)
	fail := mustVariant(t, f.h, f.u, VariantSpec{VariationID: bench.VariationID,
		Scheme: domain.Scheme{Style: domain.StyleStraight, Sets: 3, TargetWeight: &w, ToFailure: true}})
	if fail.ID == f.bench.ID || fail.SchemeKey != "3xF" || fail.Reps != nil || !fail.ToFailure {
		t.Fatalf("variant = %+v", fail)
	}

	unknown := Segment{Weight: 14000, ToFailure: true}
	counted := Segment{Weight: 13500, Reps: ptr64(8), ToFailure: true}
	f.workoutWith(t, "2026-11-02", done{fail, []NewSet{segs(reps(13500, 6))}})
	wk := f.workoutWith(t, "2026-11-04", done{fail, []NewSet{segs(unknown), segs(counted)}})

	// An uncounted set adds a set but no reps or volume.
	tot := TotalsOf(wk)
	if tot.Sets != 2 || tot.Reps != 8 || tot.Volume != 13500*8 {
		t.Fatalf("totals = %+v", tot)
	}
	got := wk.Entries[0].Sets[0].Segments[0]
	if !got.ToFailure || got.Reps != nil {
		t.Fatalf("segment = %+v", got)
	}
	// It still counts for the heaviest weight, but not for most reps.
	ps := f.prsOf(t, wk)
	if !strings.Contains(ps, "variation heaviest 14000(13500)") || strings.Contains(ps, "most_reps 0") {
		t.Fatalf("prs = %s", ps)
	}
}

// Migration 0009 rebuilds two tables; existing rows must survive it.
func TestMigrationToFailureKeepsRows(t *testing.T) {
	ctx := context.Background()
	db, err := Open(filepath.Join(t.TempDir(), "old.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	old := fstest.MapFS{}
	names, err := fs.Glob(migrations.FS, "*.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, n := range names {
		if n < "0009" {
			b, err := fs.ReadFile(migrations.FS, n)
			if err != nil {
				t.Fatal(err)
			}
			old[n] = &fstest.MapFile{Data: b}
		}
	}
	if err := migrate(ctx, db, old); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`INSERT INTO users (id, username, password_hash) VALUES (1, 'sample', 'x')`,
		`INSERT INTO exercises (id, user_id, name) VALUES (1, 1, 'Curl')`,
		`INSERT INTO variations (id, user_id, exercise_id, name) VALUES (1, 1, 1, 'Standard')`,
		`INSERT INTO variants (id, user_id, exercise_id, variation_id, style, sets, scheme_key) VALUES (1, 1, 1, 1, 'drop', 1, '1x10>8')`,
		`INSERT INTO variant_steps (variant_id, position, reps, target_weight) VALUES (1, 1, 10, 3000), (1, 2, 8, 2000)`,
		`INSERT INTO workouts (id, user_id, date) VALUES (1, 1, '2026-11-02')`,
		`INSERT INTO workout_entries (id, workout_id, user_id, position, variant_id) VALUES (1, 1, 1, 1, 1)`,
		`INSERT INTO logged_sets (id, user_id, entry_id, variant_id, set_number) VALUES (1, 1, 1, 1, 1)`,
		`INSERT INTO set_segments (logged_set_id, position, weight, reps) VALUES (1, 1, 3000, 10)`,
	} {
		if _, err := db.ExecContext(ctx, q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	if err := Migrate(ctx, db); err != nil {
		t.Fatal(err)
	}
	var steps, segments int
	if err := db.QueryRowContext(ctx, `SELECT (SELECT sum(reps) FROM variant_steps), (SELECT sum(reps) FROM set_segments WHERE to_failure = 0)`).Scan(&steps, &segments); err != nil {
		t.Fatal(err)
	}
	if steps != 18 || segments != 10 {
		t.Fatalf("after migration: steps %d, segments %d", steps, segments)
	}
	// A normal segment still needs a count.
	if _, err := db.ExecContext(ctx, `INSERT INTO set_segments (logged_set_id, position, weight) VALUES (1, 2, 0)`); err == nil {
		t.Fatal("a segment with no count and no failure was accepted")
	}
}
