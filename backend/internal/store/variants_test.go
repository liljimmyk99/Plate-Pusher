package store

import (
	"context"
	"errors"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// straight returns the spec of a straight variant of variationID: sets × reps at
// the target weight (hundredths of a pound).
func straight(variationID, sets, reps, weight int64) VariantSpec {
	return VariantSpec{VariationID: variationID, Scheme: domain.Scheme{Style: domain.StyleStraight, Sets: sets, Reps: &reps, TargetWeight: &weight}}
}

// drop returns the spec of a one-set drop variant of variationID with these
// steps.
func drop(variationID int64, steps ...domain.Step) VariantSpec {
	return VariantSpec{VariationID: variationID, Scheme: domain.Scheme{Style: domain.StyleDrop, Sets: 1, Steps: steps}}
}

// mustVariant creates the variant spec describes for userID in h, or finds the
// one with that scheme, and returns it. An error fails t.
func mustVariant(t *testing.T, h *testDBHandle, userID int64, spec VariantSpec) Variant {
	t.Helper()
	v, _, err := CreateVariant(context.Background(), h.db, userID, spec)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

type variantFixture struct {
	h        *testDBHandle
	u, other int64
	curl     Exercise
	std, inc int64 // variation ids
}

// newVariantFixture returns a new database with two users, the first with an
// exercise Curl that has a Standard and an Incline variation. A setup error
// fails t.
func newVariantFixture(t *testing.T) *variantFixture {
	t.Helper()
	ctx := context.Background()
	h := newTestDBHandle(t)
	f := &variantFixture{h: h, u: addTestUser(t, ctx, h, "one"), other: addTestUser(t, ctx, h, "two")}
	g := groupIDs(t, h, f.u)
	f.curl = mustExercise(t, h, f.u, NewExercise{Name: "Curl", GroupIDs: []int64{g["Arms"]}})
	f.std = f.curl.Variations[0].ID
	inc, err := CreateVariation(ctx, h.db, f.u, f.curl.ID, NewVariation{Name: "Incline", ExistingName: "Standard"})
	if err != nil {
		t.Fatal(err)
	}
	f.inc = inc.ID
	return f
}

func TestVariantGetOrCreate(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	a, existed, err := CreateVariant(ctx, f.h.db, f.u, straight(f.std, 3, 14, 9500))
	if err != nil || existed || a.SchemeKey != "3x14" || *a.TargetWeight != 9500 || a.ExerciseName != "Curl" || a.DisplayName != "Curl · Standard" {
		t.Fatalf("create = %+v existed=%v err=%v", a, existed, err)
	}
	// The same scheme again returns the existing variant, target unchanged.
	again, existed, err := CreateVariant(ctx, f.h.db, f.u, straight(f.std, 3, 14, 20000))
	if err != nil || !existed || again.ID != a.ID || *again.TargetWeight != 9500 {
		t.Fatalf("again = %+v existed=%v err=%v", again, existed, err)
	}
	// 4 × 10, the same scheme in another variation, and a drop are all separate.
	b := mustVariant(t, f.h, f.u, straight(f.std, 4, 10, 11500))
	c := mustVariant(t, f.h, f.u, straight(f.inc, 3, 14, 7000))
	d := mustVariant(t, f.h, f.u, drop(f.std, domain.Step{Reps: 10, Weight: 5000}, domain.Step{Reps: 8, Weight: 6000}))
	ids := map[int64]bool{a.ID: true, b.ID: true, c.ID: true, d.ID: true}
	if len(ids) != 4 || d.SchemeKey != "1x10>8" || len(d.Steps) != 2 || d.TargetWeight != nil {
		t.Fatalf("variants not distinct: %v %+v", ids, d)
	}
	vs, err := ListVariants(ctx, f.h.db, f.u, f.curl.ID, false)
	if err != nil || len(vs) != 4 {
		t.Fatalf("list = %d, %v", len(vs), err)
	}
}

func TestVariantSchemeErrors(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	_, _, err := CreateVariant(ctx, f.h.db, f.u, drop(f.std, domain.Step{Reps: 10, Weight: 5000}))
	wantRule(t, err, "drop_too_short")
	_, _, err = CreateVariant(ctx, f.h.db, f.u, straight(f.std, 3, 10, -100))
	wantRule(t, err, "negative_weight")
	g := groupIDs(t, f.h, f.u)
	plank := mustExercise(t, f.h, f.u, NewExercise{Name: "Plank", GroupIDs: []int64{g["Arms"]}, Tracking: TrackingDuration})
	_, _, err = CreateVariant(ctx, f.h.db, f.u, drop(plank.Variations[0].ID, domain.Step{Reps: 1, Weight: 0}, domain.Step{Reps: 1, Weight: 0}))
	wantRule(t, err, "drop_needs_weight_reps")
	secs := int64(60)
	v, _, err := CreateVariant(ctx, f.h.db, f.u, VariantSpec{VariationID: plank.Variations[0].ID, Scheme: domain.Scheme{Style: domain.StyleStraight, Sets: 3, TargetSeconds: &secs}})
	if err != nil || v.SchemeKey != "3" || *v.TargetSeconds != 60 {
		t.Fatalf("duration = %+v, %v", v, err)
	}
	// Rising and mixed drops are fine.
	mustVariant(t, f.h, f.u, drop(f.std, domain.Step{Reps: 6, Weight: 5000}, domain.Step{Reps: 8, Weight: 6000}, domain.Step{Reps: 10, Weight: 7000}))
	mustVariant(t, f.h, f.u, drop(f.std, domain.Step{Reps: 10, Weight: 5000}, domain.Step{Reps: 10, Weight: 5000}, domain.Step{Reps: 12, Weight: 4000}))
}

func TestVariantTargetsAreIndependent(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	a := mustVariant(t, f.h, f.u, straight(f.std, 3, 14, 9500))
	b := mustVariant(t, f.h, f.u, straight(f.std, 4, 10, 11500))
	c := mustVariant(t, f.h, f.u, straight(f.inc, 3, 14, 7000))
	d := mustVariant(t, f.h, f.u, drop(f.std, domain.Step{Reps: 10, Weight: 5000}, domain.Step{Reps: 8, Weight: 4000}))
	ss := mustExec(t, f.h.db, `INSERT INTO supersets (user_id) VALUES (?)`, f.u)
	inSS := mustExec(t, f.h.db, `INSERT INTO variants (user_id, exercise_id, variation_id, superset_id, style, sets, reps, scheme_key, target_weight)
		VALUES (?, ?, ?, ?, 'straight', 3, 14, '3x14', 8000)`, f.u, f.curl.ID, f.std, ss)

	w := int64(10000)
	a2, err := UpdateVariantTarget(ctx, f.h.db, f.u, a.ID, TargetPatch{Weight: &w})
	if err != nil || *a2.TargetWeight != 10000 || a2.SchemeKey != "3x14" {
		t.Fatalf("update = %+v, %v", a2, err)
	}
	for id, want := range map[int64]int64{b.ID: 11500, c.ID: 7000, inSS: 8000} {
		v, _ := GetVariant(ctx, f.h.db, f.u, id)
		if *v.TargetWeight != want {
			t.Fatalf("variant %d target = %d, want %d", id, *v.TargetWeight, want)
		}
	}
	d2, err := UpdateVariantTarget(ctx, f.h.db, f.u, d.ID, TargetPatch{StepWeights: []int64{5500, 6000}})
	if err != nil || d2.Steps[0].Weight != 5500 || d2.Steps[1].Weight != 6000 || d2.Steps[0].Reps != 10 {
		t.Fatalf("drop update = %+v, %v", d2, err)
	}
	_, err = UpdateVariantTarget(ctx, f.h.db, f.u, d.ID, TargetPatch{StepWeights: []int64{1}})
	wantInvalid(t, err)
	_, err = UpdateVariantTarget(ctx, f.h.db, f.u, d.ID, TargetPatch{Weight: &w})
	wantInvalid(t, err)
	neg := int64(-5)
	_, err = UpdateVariantTarget(ctx, f.h.db, f.u, a.ID, TargetPatch{Weight: &neg})
	wantRule(t, err, "negative_weight")
}

func TestVariantUsageArchiveDelete(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	a := mustVariant(t, f.h, f.u, straight(f.std, 3, 14, 9500))
	r1 := mustExec(t, f.h.db, `INSERT INTO routines (user_id, name, sort_order) VALUES (?, 'Arms A', 1)`, f.u)
	r2 := mustExec(t, f.h.db, `INSERT INTO routines (user_id, name, sort_order) VALUES (?, 'Arms B', 2)`, f.u)
	mustExec(t, f.h.db, `INSERT INTO routine_items (routine_id, user_id, position, variant_id) VALUES (?, ?, 1, ?)`, r1, f.u, a.ID)
	mustExec(t, f.h.db, `INSERT INTO routine_items (routine_id, user_id, position, variant_id) VALUES (?, ?, 1, ?)`, r2, f.u, a.ID)
	v, _ := GetVariant(ctx, f.h.db, f.u, a.ID)
	if len(v.UsedBy) != 2 || v.UsedBy[0].Name != "Arms A" {
		t.Fatalf("used_by = %+v", v.UsedBy)
	}
	wantRule(t, DeleteVariant(ctx, f.h.db, f.u, a.ID), "variant_in_use")
	if v, err := SetVariantArchived(ctx, f.h.db, f.u, a.ID, true); err != nil || !v.Archived {
		t.Fatalf("archive = %+v, %v", v, err)
	}
	if vs, _ := ListVariants(ctx, f.h.db, f.u, f.curl.ID, false); len(vs) != 0 {
		t.Fatalf("archived listed")
	}
	mustExec(t, f.h.db, `DELETE FROM routine_items`)
	if err := DeleteVariant(ctx, f.h.db, f.u, a.ID); err != nil {
		t.Fatal(err)
	}
}

func TestVariantTenancy(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	a := mustVariant(t, f.h, f.u, straight(f.std, 3, 14, 9500))
	// The other user can't use this user's variation, or see or change the variant.
	_, _, err := CreateVariant(ctx, f.h.db, f.other, straight(f.std, 5, 5, 100))
	wantInvalid(t, err)
	if _, err := GetVariant(ctx, f.h.db, f.other, a.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get = %v", err)
	}
	w := int64(1)
	if _, err := UpdateVariantTarget(ctx, f.h.db, f.other, a.ID, TargetPatch{Weight: &w}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("update = %v", err)
	}
	if _, err := SetVariantArchived(ctx, f.h.db, f.other, a.ID, true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("archive = %v", err)
	}
	if err := DeleteVariant(ctx, f.h.db, f.other, a.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete = %v", err)
	}
	if _, err := ListVariants(ctx, f.h.db, f.other, f.curl.ID, true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("list = %v", err)
	}
}
