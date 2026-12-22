package store

import (
	"context"
	"errors"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// spec returns a superset member described by the variant spec s.
func spec(s VariantSpec) MemberInput { return MemberInput{Spec: &s} }

func TestSupersetSameExerciseTwiceAndDropMember(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	iso := mustVariant(t, f.h, f.u, straight(f.std, 3, 12, 3000))
	name := " Curl pair "
	ss, err := CreateSuperset(ctx, f.h.db, f.u, &name, []MemberInput{
		spec(straight(f.std, 3, 12, 2500)),
		spec(straight(f.inc, 3, 12, 2000)),
		spec(drop(f.std, domain.Step{Reps: 10, Weight: 2000}, domain.Step{Reps: 12, Weight: 1500})),
	})
	if err != nil {
		t.Fatal(err)
	}
	if *ss.Name != "Curl pair" || len(ss.Members) != 3 || ss.Members[0].Position != 1 || *ss.Members[1].Variant.ShownName != "Incline" {
		t.Fatalf("superset = %+v", ss)
	}
	a := ss.Members[0].Variant
	if a.ID == iso.ID || a.SupersetID == nil || *a.SupersetID != ss.ID || *a.TargetWeight != 2500 {
		t.Fatalf("member A = %+v (isolated %d)", a, iso.ID)
	}
	// Changing the superset member's target leaves the isolated variant alone, and the reverse.
	w := int64(2700)
	if _, err := UpdateVariantTarget(ctx, f.h.db, f.u, a.ID, TargetPatch{Weight: &w}); err != nil {
		t.Fatal(err)
	}
	if v, _ := GetVariant(ctx, f.h.db, f.u, iso.ID); *v.TargetWeight != 3000 {
		t.Fatalf("isolated changed to %d", *v.TargetWeight)
	}
	// The same variant twice is rejected.
	_, err = CreateSuperset(ctx, f.h.db, f.u, nil, []MemberInput{spec(straight(f.std, 3, 12, 1)), spec(straight(f.std, 3, 12, 2))})
	wantRule(t, err, "superset_duplicate_member")
	_, err = CreateSuperset(ctx, f.h.db, f.u, nil, []MemberInput{spec(straight(f.std, 3, 12, 1))})
	wantRule(t, err, "superset_too_small")
	_, err = CreateSuperset(ctx, f.h.db, f.u, nil, []MemberInput{{VariantID: &iso.ID}, spec(straight(f.std, 3, 12, 1))})
	wantInvalid(t, err)
	// A failed create leaves nothing behind.
	var n int
	if err := f.h.db.QueryRow(`SELECT count(*) FROM supersets`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("supersets = %d, %v", n, err)
	}
}

func TestSupersetReplaceMembersAndRules(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	ss, err := CreateSuperset(ctx, f.h.db, f.u, nil, []MemberInput{spec(straight(f.std, 3, 12, 2500)), spec(straight(f.inc, 3, 10, 2000))})
	if err != nil {
		t.Fatal(err)
	}
	a, b := ss.Members[0].Variant.ID, ss.Members[1].Variant.ID
	// Reorder, then add a third member.
	ss, err = ReplaceSupersetMembers(ctx, f.h.db, f.u, ss.ID, []MemberInput{{VariantID: &b}, {VariantID: &a}, spec(straight(f.inc, 4, 8, 2200))})
	if err != nil || len(ss.Members) != 3 || ss.Members[0].Variant.ID != b {
		t.Fatalf("replace = %+v, %v", ss, err)
	}
	// Another superset's or an isolated variant can't be kept by id.
	iso := mustVariant(t, f.h, f.u, straight(f.std, 5, 5, 100))
	_, err = ReplaceSupersetMembers(ctx, f.h.db, f.u, ss.ID, []MemberInput{{VariantID: &iso.ID}, {VariantID: &a}})
	wantInvalid(t, err)
	_, err = ReplaceSupersetMembers(ctx, f.h.db, f.u, ss.ID, []MemberInput{{VariantID: &a}, {VariantID: &a}})
	wantRule(t, err, "superset_duplicate_member")

	r := mustExec(t, f.h.db, `INSERT INTO routines (user_id, name) VALUES (?, 'Arms')`, f.u)
	mustExec(t, f.h.db, `INSERT INTO routine_items (routine_id, user_id, position, superset_id) VALUES (?, ?, 1, ?)`, r, f.u, ss.ID)
	ss, _ = GetSuperset(ctx, f.h.db, f.u, ss.ID)
	if len(ss.UsedBy) != 1 || ss.UsedBy[0].Name != "Arms" {
		t.Fatalf("used_by = %+v", ss.UsedBy)
	}
	if v, _ := GetVariant(ctx, f.h.db, f.u, a); len(v.UsedBy) != 1 {
		t.Fatalf("member used_by = %+v", v.UsedBy)
	}
	wantRule(t, DeleteSuperset(ctx, f.h.db, f.u, ss.ID), "superset_in_use")
	if ss, err = SetSupersetArchived(ctx, f.h.db, f.u, ss.ID, true); err != nil || !ss.Archived {
		t.Fatalf("archive = %+v, %v", ss, err)
	}
	if list, _ := ListSupersets(ctx, f.h.db, f.u, false); len(list) != 0 {
		t.Fatal("archived superset listed")
	}
	if ss, err = RenameSuperset(ctx, f.h.db, f.u, ss.ID, nil); err != nil || ss.Name != nil {
		t.Fatalf("clear name = %+v, %v", ss, err)
	}
	mustExec(t, f.h.db, `DELETE FROM routine_items`)
	if err := DeleteSuperset(ctx, f.h.db, f.u, ss.ID); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := f.h.db.QueryRow(`SELECT count(*) FROM variants WHERE superset_id IS NOT NULL`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("member variants left: %d, %v", n, err)
	}
}

func TestSupersetTenancy(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	ss, err := CreateSuperset(ctx, f.h.db, f.u, nil, []MemberInput{spec(straight(f.std, 3, 12, 2500)), spec(straight(f.inc, 3, 10, 2000))})
	if err != nil {
		t.Fatal(err)
	}
	// nf fails the test unless err is ErrNotFound; what names the operation in
	// the message.
	nf := func(what string, err error) {
		t.Helper()
		if !errors.Is(err, ErrNotFound) {
			t.Fatalf("%s = %v", what, err)
		}
	}
	_, err = GetSuperset(ctx, f.h.db, f.other, ss.ID)
	nf("get", err)
	_, err = RenameSuperset(ctx, f.h.db, f.other, ss.ID, nil)
	nf("rename", err)
	_, err = SetSupersetArchived(ctx, f.h.db, f.other, ss.ID, true)
	nf("archive", err)
	nf("delete", DeleteSuperset(ctx, f.h.db, f.other, ss.ID))
	a := ss.Members[0].Variant.ID
	_, err = ReplaceSupersetMembers(ctx, f.h.db, f.other, ss.ID, []MemberInput{{VariantID: &a}, {VariantID: &a}})
	nf("replace", err)
	// Members can't use another user's variations.
	_, err = CreateSuperset(ctx, f.h.db, f.other, nil, []MemberInput{spec(straight(f.std, 3, 12, 1)), spec(straight(f.inc, 3, 12, 1))})
	wantInvalid(t, err)
	if list, _ := ListSupersets(ctx, f.h.db, f.other, true); len(list) != 0 {
		t.Fatal("other user sees supersets")
	}
}

func TestExercisePageGroupsEverything(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	a := mustVariant(t, f.h, f.u, straight(f.std, 3, 14, 9500))
	mustVariant(t, f.h, f.u, straight(f.inc, 4, 8, 7000))
	if _, err := SetVariantArchived(ctx, f.h.db, f.u, a.ID, true); err != nil {
		t.Fatal(err)
	}
	g := groupIDs(t, f.h, f.u)
	push := mustExercise(t, f.h, f.u, NewExercise{Name: "Pushdown", GroupIDs: []int64{g["Arms"]}})
	ss, err := CreateSuperset(ctx, f.h.db, f.u, nil, []MemberInput{spec(straight(f.std, 3, 12, 2500)), spec(straight(push.Variations[0].ID, 3, 12, 4000))})
	if err != nil {
		t.Fatal(err)
	}
	// A superset without this exercise is left out.
	if _, err := CreateSuperset(ctx, f.h.db, f.u, nil, []MemberInput{spec(straight(push.Variations[0].ID, 3, 10, 1)), spec(straight(push.Variations[0].ID, 4, 10, 1))}); err != nil {
		t.Fatal(err)
	}
	p, err := GetExercisePage(ctx, f.h.db, f.u, f.curl.ID, "2026-12-01")
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Variants) != 3 || len(p.Supersets) != 1 || p.Supersets[0].ID != ss.ID || p.Exercise.Name != "Curl" {
		t.Fatalf("page = %d variants, %d supersets", len(p.Variants), len(p.Supersets))
	}
	if _, err := GetExercisePage(ctx, f.h.db, f.other, f.curl.ID, "2026-12-01"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("tenancy = %v", err)
	}
}
