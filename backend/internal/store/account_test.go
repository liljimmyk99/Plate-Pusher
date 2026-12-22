package store

import (
	"context"
	"strings"
	"testing"
)

func TestDeleteAllDataKeepsOtherUsersAndLists(t *testing.T) {
	f := newWorkoutFixture(t)
	ctx := context.Background()
	w := f.start(t, true, "2026-01-05")
	f.rawSet(t, w.Entries[0].ID, w.Entries[0].Variant.ID, 1, 13500, 10)

	count := func(table string, user int64) (n int) {
		t.Helper()
		if err := f.h.db.QueryRow(`SELECT count(*) FROM `+table+` WHERE user_id = ?`, user).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	other, err := AddUser(ctx, f.h.db, NewUser{Username: "bystander", PasswordHash: "x", Role: RoleMember})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := DeleteAllData(ctx, f.h.db, other); err != nil {
		t.Fatal(err)
	}
	if count("logged_sets", f.u) != 1 {
		t.Fatal("another user's delete touched this user's history")
	}

	c, err := DeleteAllData(ctx, f.h.db, f.u)
	if err != nil {
		t.Fatal(err)
	}
	if c.Workouts != 1 || c.Routines == 0 || c.Exercises == 0 {
		t.Fatalf("counts = %+v", c)
	}
	for _, table := range []string{"workouts", "workout_entries", "logged_sets", "routines", "routine_items", "supersets", "exercises", "variations", "variants", "variant_targets", "imports"} {
		if n := count(table, f.u); n != 0 {
			t.Errorf("%s: %d rows left", table, n)
		}
	}
	if count("muscle_groups", f.u) == 0 || count("muscle_groups", other) == 0 {
		t.Fatal("muscle groups were deleted")
	}
}

func TestSetDisplayName(t *testing.T) {
	f := newWorkoutFixture(t)
	ctx := context.Background()
	if got, err := SetDisplayName(ctx, f.h.db, f.u, "  Sam  "); err != nil || got == nil || *got != "Sam" {
		t.Fatalf("got %v, %v", got, err)
	}
	if got, err := SetDisplayName(ctx, f.h.db, f.u, " "); err != nil || got != nil {
		t.Fatalf("clear: %v, %v", got, err)
	}
	if _, err := SetDisplayName(ctx, f.h.db, f.u, strings.Repeat("é", 101)); err == nil {
		t.Fatal("101 characters accepted")
	}
}
