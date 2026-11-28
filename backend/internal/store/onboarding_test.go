package store

import (
	"context"
	"testing"
)

func TestOnboardEverySplit(t *testing.T) {
	ctx := context.Background()
	for split, want := range SplitGroups {
		t.Run(split, func(t *testing.T) {
			h := newTestDBHandle(t)
			u := addTestUser(t, ctx, h, "one")
			if err := Onboard(ctx, h.db, u, split, 4); err != nil {
				t.Fatal(err)
			}
			gs, _ := ListRoutineGroups(ctx, h.db, u)
			if len(gs) != len(want) {
				t.Fatalf("groups = %+v, want %v", gs, want)
			}
			for i, g := range gs {
				if g.Name != want[i] {
					t.Fatalf("group %d = %s, want %s", i, g.Name, want[i])
				}
			}
			var goal, onboarded int
			if err := h.db.QueryRow(`SELECT weekly_goal, onboarded FROM users WHERE id = ?`, u).Scan(&goal, &onboarded); err != nil || goal != 4 || onboarded != 1 {
				t.Fatalf("goal=%d onboarded=%d err=%v", goal, onboarded, err)
			}
			// No routines are created, and a second call is refused without changing anything.
			if rs, _ := ListRoutines(ctx, h.db, u); len(rs) != 0 {
				t.Fatalf("routines = %d", len(rs))
			}
			wantRule(t, Onboard(ctx, h.db, u, "upper_lower", 2), "already_onboarded")
			if gs2, _ := ListRoutineGroups(ctx, h.db, u); len(gs2) != len(want) {
				t.Fatal("second call changed groups")
			}
		})
	}
}

func TestOnboardValidation(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	wantInvalid(t, Onboard(ctx, h.db, u, "bro_split", 3))
	wantInvalid(t, Onboard(ctx, h.db, u, "custom", 0))
	wantInvalid(t, Onboard(ctx, h.db, u, "custom", 8))
}
