package store

import (
	"context"
	"errors"
	"testing"
)

// addTestUser adds a member called name to dbh, using ctx, and returns the new
// user's id. An error fails t.
func addTestUser(t *testing.T, ctx context.Context, dbh *testDBHandle, name string) int64 {
	t.Helper()
	id, err := AddUser(ctx, dbh.db, NewUser{Username: name, PasswordHash: "h", Role: RoleMember})
	if err != nil {
		t.Fatal(err)
	}
	return id
}

// wantRule fails t unless err is a RuleError with this code.
func wantRule(t *testing.T, err error, code string) {
	t.Helper()
	var re *RuleError
	if !errors.As(err, &re) || re.Code != code {
		t.Fatalf("err = %v, want %s", err, code)
	}
}

// wantInvalid fails t unless err is a ValidationError.
func wantInvalid(t *testing.T, err error) {
	t.Helper()
	var ve *ValidationError
	if !errors.As(err, &ve) {
		t.Fatalf("err = %v, want a validation error", err)
	}
}

func TestNewAccountsGetTheSixMuscleGroups(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "seeded")
	gs, err := ListMuscleGroups(ctx, h.db, u, false)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, g := range gs {
		names = append(names, g.Name)
	}
	if len(names) != 6 || names[0] != "Legs" || names[5] != "Cardio" {
		t.Fatalf("seeded = %v", names)
	}
}

func TestMuscleGroupLifecycle(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	other := addTestUser(t, ctx, h, "two")

	g, err := CreateMuscleGroup(ctx, h.db, u, "  Core ")
	if err != nil || g.Name != "Core" || g.SortOrder != 7 {
		t.Fatalf("create = %+v, %v", g, err)
	}
	_, err = CreateMuscleGroup(ctx, h.db, u, "core")
	wantRule(t, err, "muscle_group_exists")
	_, err = CreateMuscleGroup(ctx, h.db, u, " ")
	wantInvalid(t, err)
	// Another user may have the same name.
	if _, err := CreateMuscleGroup(ctx, h.db, other, "Core"); err != nil {
		t.Fatal(err)
	}
	if _, err := RenameMuscleGroup(ctx, h.db, u, g.ID, "Abs"); err != nil {
		t.Fatal(err)
	}
	_, err = RenameMuscleGroup(ctx, h.db, u, g.ID, "legs")
	wantRule(t, err, "muscle_group_exists")

	// Deprecated groups leave the picker list but stay in the full list.
	if _, err := SetMuscleGroupDeprecated(ctx, h.db, u, g.ID, true); err != nil {
		t.Fatal(err)
	}
	picker, _ := ListMuscleGroups(ctx, h.db, u, false)
	all, _ := ListMuscleGroups(ctx, h.db, u, true)
	if len(picker) != 6 || len(all) != 7 || !all[6].Deprecated {
		t.Fatalf("picker=%d all=%d", len(picker), len(all))
	}
	if g, err := SetMuscleGroupDeprecated(ctx, h.db, u, g.ID, false); err != nil || g.Deprecated {
		t.Fatalf("restore = %+v, %v", g, err)
	}

	// Delete refused while in use, allowed once unused.
	ex := mustExec(t, h.db, `INSERT INTO exercises (user_id, name) VALUES (?, 'Plank')`, u)
	mustExec(t, h.db, `INSERT INTO exercise_muscle_groups (exercise_id, muscle_group_id, user_id) VALUES (?, ?, ?)`, ex, g.ID, u)
	wantRule(t, DeleteMuscleGroup(ctx, h.db, u, g.ID), "muscle_group_in_use")
	mustExec(t, h.db, `DELETE FROM exercises WHERE id = ?`, ex)
	if err := DeleteMuscleGroup(ctx, h.db, u, g.ID); err != nil {
		t.Fatal(err)
	}
}

func TestMuscleGroupReorder(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	gs, _ := ListMuscleGroups(ctx, h.db, u, true)
	ids := []int64{}
	for i := len(gs) - 1; i >= 0; i-- {
		ids = append(ids, gs[i].ID)
	}
	if err := ReorderMuscleGroups(ctx, h.db, u, ids); err != nil {
		t.Fatal(err)
	}
	after, _ := ListMuscleGroups(ctx, h.db, u, true)
	if after[0].Name != "Cardio" {
		t.Fatalf("first = %s", after[0].Name)
	}
	wantInvalid(t, ReorderMuscleGroups(ctx, h.db, u, ids[:3]))
	wantInvalid(t, ReorderMuscleGroups(ctx, h.db, u, append(ids[:5:5], ids[0])))
}

func TestMuscleGroupTenancy(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	other := addTestUser(t, ctx, h, "two")
	theirs, _ := ListMuscleGroups(ctx, h.db, other, true)
	id := theirs[0].ID
	if _, err := GetMuscleGroup(ctx, h.db, u, id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get = %v", err)
	}
	if _, err := RenameMuscleGroup(ctx, h.db, u, id, "Mine"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("rename = %v", err)
	}
	if _, err := SetMuscleGroupDeprecated(ctx, h.db, u, id, true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("deprecate = %v", err)
	}
	if err := DeleteMuscleGroup(ctx, h.db, u, id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete = %v", err)
	}
	mine, _ := ListMuscleGroups(ctx, h.db, u, true)
	ids := []int64{id}
	for _, g := range mine[1:] {
		ids = append(ids, g.ID)
	}
	wantInvalid(t, ReorderMuscleGroups(ctx, h.db, u, ids))
}
