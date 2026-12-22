package store

import (
	"context"
	"errors"
	"testing"
)

const oldTS = "2020-01-01T00:00:00.000Z"

// item returns a routine item holding the variant v.
func item(v Variant) ItemInput { return ItemInput{VariantID: &v.ID} }

// ssItem returns a routine item holding the superset s.
func ssItem(s Superset) ItemInput { return ItemInput{SupersetID: &s.ID} }

// id64 returns a pointer to id.
func id64(id int64) *int64 { return &id }

// mustRoutine creates the routine n for userID in h and returns it. An error
// fails t.
func mustRoutine(t *testing.T, h *testDBHandle, userID int64, n NewRoutine) RoutineDetail {
	t.Helper()
	r, err := CreateRoutine(context.Background(), h.db, userID, n)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestRoutineGroups(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	legs, err := CreateRoutineGroup(ctx, f.h.db, f.u, "Legs")
	if err != nil || legs.SortOrder != 1 {
		t.Fatalf("create = %+v, %v", legs, err)
	}
	_, err = CreateRoutineGroup(ctx, f.h.db, f.u, "LEGS")
	wantRule(t, err, "routine_group_exists")
	push, _ := CreateRoutineGroup(ctx, f.h.db, f.u, "Push")
	if _, err := RenameRoutineGroup(ctx, f.h.db, f.u, push.ID, "Chest"); err != nil {
		t.Fatal(err)
	}
	if err := ReorderRoutineGroups(ctx, f.h.db, f.u, []int64{push.ID, legs.ID}); err != nil {
		t.Fatal(err)
	}
	if gs, _ := ListRoutineGroups(ctx, f.h.db, f.u); gs[0].Name != "Chest" {
		t.Fatalf("order = %+v", gs)
	}
	v := mustVariant(t, f.h, f.u, straight(f.std, 3, 10, 100))
	inLegs := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Legs A", GroupID: &legs.ID, Items: []ItemInput{item(v)}})
	mustRoutine(t, f.h, f.u, NewRoutine{Name: "Loose", Items: []ItemInput{item(v)}})
	// Deleting a group keeps its routines, in No group after the ones already there.
	if err := DeleteRoutineGroup(ctx, f.h.db, f.u, legs.ID); err != nil {
		t.Fatal(err)
	}
	rs, _ := ListRoutines(ctx, f.h.db, f.u)
	if len(rs) != 2 || rs[0].Name != "Loose" || rs[1].ID != inLegs.ID || rs[1].GroupID != nil {
		t.Fatalf("after delete = %+v", rs)
	}
}

func TestRoutineUpdatedAtFollowsItemsOnly(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	a := mustVariant(t, f.h, f.u, straight(f.std, 3, 14, 9500))
	b := mustVariant(t, f.h, f.u, straight(f.inc, 3, 10, 7000))
	r := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Arms A", Items: []ItemInput{item(a)}})
	if r.CreatedAt == "" || r.CreatedAt != r.UpdatedAt || r.ItemCount != 1 {
		t.Fatalf("created = %+v", r.Routine)
	}
	g, _ := CreateRoutineGroup(ctx, f.h.db, f.u, "Arms")
	// reset sets the routine's updated_at back to oldTS.
	reset := func() { mustExec(t, f.h.db, `UPDATE routines SET updated_at = ? WHERE id = ?`, oldTS, r.ID) }
	// updated reports whether the routine's updated_at has moved on from oldTS.
	updated := func() bool {
		got, _ := GetRoutine(ctx, f.h.db, f.u, r.ID)
		return got.UpdatedAt != oldTS
	}
	// check resets updated_at, runs op and fails the test if op fails or if
	// whether updated_at changed isn't want. what names the operation in the
	// messages.
	check := func(what string, want bool, op func() error) {
		t.Helper()
		reset()
		if err := op(); err != nil {
			t.Fatalf("%s: %v", what, err)
		}
		if updated() != want {
			t.Fatalf("%s: updated_at changed = %v, want %v", what, !want, want)
		}
	}
	name := "Arms Heavy"
	w := int64(10000)
	check("rename", false, func() error { _, err := UpdateRoutine(ctx, f.h.db, f.u, r.ID, RoutinePatch{Name: &name}); return err })
	check("move group", false, func() error {
		_, err := UpdateRoutine(ctx, f.h.db, f.u, r.ID, RoutinePatch{GroupSet: true, GroupID: &g.ID})
		return err
	})
	check("target edit", false, func() error {
		_, err := UpdateVariantTarget(ctx, f.h.db, f.u, a.ID, TargetPatch{Weight: &w})
		return err
	})
	check("same items", false, func() error { _, err := ReplaceRoutineItems(ctx, f.h.db, f.u, r.ID, []ItemInput{item(a)}); return err })
	check("add", true, func() error {
		_, err := ReplaceRoutineItems(ctx, f.h.db, f.u, r.ID, []ItemInput{item(a), item(b)})
		return err
	})
	check("reorder", true, func() error {
		_, err := ReplaceRoutineItems(ctx, f.h.db, f.u, r.ID, []ItemInput{item(b), item(a)})
		return err
	})
	check("remove", true, func() error { _, err := ReplaceRoutineItems(ctx, f.h.db, f.u, r.ID, []ItemInput{item(b)}); return err })
	check("reorder routines", false, func() error { return ReorderRoutines(ctx, f.h.db, f.u, &g.ID, []int64{r.ID}) })
}

func TestRoutineItemsDuplicateAndCopy(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	a := mustVariant(t, f.h, f.u, straight(f.std, 3, 14, 9500))
	ss, err := CreateSuperset(ctx, f.h.db, f.u, nil, []MemberInput{spec(straight(f.std, 3, 12, 2500)), spec(straight(f.inc, 3, 12, 2000))})
	if err != nil {
		t.Fatal(err)
	}
	notes := "Go slow"
	r := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Arms A", Notes: &notes, Items: []ItemInput{item(a), ssItem(ss)}})
	if len(r.Items) != 2 || r.Items[0].Variant.ID != a.ID || r.Items[1].Superset.ID != ss.ID || len(r.Items[1].Superset.Members) != 2 {
		t.Fatalf("items = %+v", r.Items)
	}
	// A superset's member variant can't be a routine item; neither can both or neither.
	member := ss.Members[0].Variant
	_, err = ReplaceRoutineItems(ctx, f.h.db, f.u, r.ID, []ItemInput{item(member)})
	wantInvalid(t, err)
	_, err = ReplaceRoutineItems(ctx, f.h.db, f.u, r.ID, []ItemInput{{VariantID: &a.ID, SupersetID: &ss.ID}})
	wantInvalid(t, err)
	_, err = ReplaceRoutineItems(ctx, f.h.db, f.u, r.ID, []ItemInput{{}})
	wantInvalid(t, err)

	mustExec(t, f.h.db, `UPDATE routines SET created_at = ?, updated_at = ? WHERE id = ?`, oldTS, oldTS, r.ID)
	dup, err := DuplicateRoutine(ctx, f.h.db, f.u, r.ID, "Arms B", false, nil)
	if err != nil || dup.Name != "Arms B" || len(dup.Items) != 2 || dup.CreatedAt == oldTS || *dup.Notes != "Go slow" || dup.SortOrder != 2 {
		t.Fatalf("duplicate = %+v, %v", dup, err)
	}
	cp := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Arms C", CopyFrom: &r.ID})
	if cp.ItemCount != 2 {
		t.Fatalf("copy = %+v", cp.Routine)
	}
	// Deleting a routine leaves the others and the variants alone.
	if err := DeleteRoutine(ctx, f.h.db, f.u, r.ID); err != nil {
		t.Fatal(err)
	}
	if v, err := GetVariant(ctx, f.h.db, f.u, a.ID); err != nil || len(v.UsedBy) != 2 {
		t.Fatalf("variant after delete = %+v, %v", v.UsedBy, err)
	}
}

func TestSuggestedRoutine(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	v := mustVariant(t, f.h, f.u, straight(f.std, 3, 10, 100))
	g1, _ := CreateRoutineGroup(ctx, f.h.db, f.u, "Push")
	g2, _ := CreateRoutineGroup(ctx, f.h.db, f.u, "Pull")
	mustRoutine(t, f.h, f.u, NewRoutine{Name: "Empty", GroupID: &g1.ID})
	loose := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Loose", Items: []ItemInput{item(v)}})
	pull := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Pull A", GroupID: &g2.ID, Items: []ItemInput{item(v)}})
	// suggested returns the name of the routine marked Suggested, or "" when
	// none is. It fails the test when more than one is.
	suggested := func() string {
		rs, err := ListRoutines(ctx, f.h.db, f.u)
		if err != nil {
			t.Fatal(err)
		}
		name, n := "", 0
		for _, r := range rs {
			if r.Suggested {
				name, n = r.Name, n+1
			}
		}
		if n > 1 {
			t.Fatalf("%d routines suggested", n)
		}
		return name
	}
	// Nothing done yet: the first routine with items in the user's order (groups first, then No group).
	if got := suggested(); got != "Pull A" {
		t.Fatalf("suggested = %q", got)
	}
	if err := ReorderRoutineGroups(ctx, f.h.db, f.u, []int64{g2.ID, g1.ID}); err != nil {
		t.Fatal(err)
	}
	if _, err := UpdateRoutine(ctx, f.h.db, f.u, pull.ID, RoutinePatch{GroupSet: true}); err != nil {
		t.Fatal(err)
	}
	if got := suggested(); got != loose.Name {
		t.Fatalf("after move = %q", got)
	}
}

func TestRoutineTenancy(t *testing.T) {
	ctx := context.Background()
	f := newVariantFixture(t)
	v := mustVariant(t, f.h, f.u, straight(f.std, 3, 10, 100))
	g, _ := CreateRoutineGroup(ctx, f.h.db, f.u, "Mine")
	r := mustRoutine(t, f.h, f.u, NewRoutine{Name: "Mine", GroupID: &g.ID, Items: []ItemInput{item(v)}})
	o := f.other
	// nf fails the test unless err is ErrNotFound; what names the operation in
	// the message.
	nf := func(what string, err error) {
		t.Helper()
		if !errors.Is(err, ErrNotFound) {
			t.Fatalf("%s = %v", what, err)
		}
	}
	_, err := GetRoutine(ctx, f.h.db, o, r.ID)
	nf("get", err)
	name := "X"
	_, err = UpdateRoutine(ctx, f.h.db, o, r.ID, RoutinePatch{Name: &name})
	nf("update", err)
	_, err = ReplaceRoutineItems(ctx, f.h.db, o, r.ID, nil)
	nf("items", err)
	_, err = DuplicateRoutine(ctx, f.h.db, o, r.ID, "X", false, nil)
	nf("duplicate", err)
	nf("delete", DeleteRoutine(ctx, f.h.db, o, r.ID))
	_, err = RenameRoutineGroup(ctx, f.h.db, o, g.ID, "X")
	nf("rename group", err)
	nf("delete group", DeleteRoutineGroup(ctx, f.h.db, o, g.ID))
	nf("reorder in group", ReorderRoutines(ctx, f.h.db, o, &g.ID, []int64{r.ID}))
	// Another user's group, variant or routine can't be used.
	_, err = CreateRoutine(ctx, f.h.db, o, NewRoutine{Name: "X", GroupID: &g.ID})
	wantInvalid(t, err)
	_, err = CreateRoutine(ctx, f.h.db, o, NewRoutine{Name: "X", Items: []ItemInput{item(v)}})
	wantInvalid(t, err)
	_, err = CreateRoutine(ctx, f.h.db, o, NewRoutine{Name: "X", CopyFrom: &r.ID})
	wantInvalid(t, err)
	if rs, _ := ListRoutines(ctx, f.h.db, o); len(rs) != 0 {
		t.Fatal("other user sees routines")
	}
	if gs, _ := ListRoutineGroups(ctx, f.h.db, o); len(gs) != 0 {
		t.Fatal("other user sees groups")
	}
}
