package store

import (
	"context"
	"testing"
)

func TestMatchNames(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	other := addTestUser(t, ctx, h, "two")
	g := groupIDs(t, h, u)
	bench := mustExercise(t, h, u, NewExercise{Name: "Bench Press", GroupIDs: []int64{g["Chest"]}})
	db := mustExercise(t, h, u, NewExercise{Name: "Dumbbell Curl", GroupIDs: []int64{g["Arms"]}})
	mustExercise(t, h, other, NewExercise{Name: "Leg Extension", GroupIDs: []int64{groupIDs(t, h, other)["Legs"]}})

	tx, _ := h.db.BeginTx(ctx, nil)
	if made, err := addAliasTx(ctx, tx, u, bench.ID, nil, "Flat Bar Press"); err != nil || !made {
		t.Fatalf("alias: %v %v", made, err)
	}
	tx.Commit()

	got, err := MatchNames(ctx, h.db, u, []string{"bench press", "FLAT BAR PRESS", "Bench-Press", "DB Curl", "Leg Extension", "Plank"})
	if err != nil {
		t.Fatal(err)
	}
	want := []struct {
		kind string
		ex   int64
	}{{MatchExact, bench.ID}, {MatchAlias, bench.ID}, {MatchSimilar, bench.ID}, {MatchSimilar, db.ID}, {MatchNew, 0}, {MatchNew, 0}}
	for i, w := range want {
		m := got[i]
		if m.Kind != w.kind {
			t.Errorf("%q: kind = %s, want %s", m.Name, m.Kind, w.kind)
		}
		switch m.Kind {
		case MatchExact, MatchAlias:
			if m.Exercise == nil || m.Exercise.ID != w.ex {
				t.Errorf("%q: exercise = %+v", m.Name, m.Exercise)
			}
		case MatchSimilar:
			if len(m.Similar) != 1 || m.Similar[0].ID != w.ex {
				t.Errorf("%q: similar = %+v", m.Name, m.Similar)
			}
		}
	}
}

func TestAliasMakesLaterImportsMatchAutomatically(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	row := mustExercise(t, h, u, NewExercise{Name: "Barbell Row", GroupIDs: []int64{g["Back"]}})
	first, _ := MatchNames(ctx, h.db, u, []string{"Bent Over Rows"})
	if first[0].Kind != MatchNew {
		t.Fatalf("first = %+v", first[0])
	}
	tx, _ := h.db.BeginTx(ctx, nil)
	if _, err := addAliasTx(ctx, tx, u, row.ID, nil, "Bent Over Rows"); err != nil {
		t.Fatal(err)
	}
	tx.Commit()
	again, _ := MatchNames(ctx, h.db, u, []string{"bent over rows"})
	if again[0].Kind != MatchAlias || again[0].Exercise.ID != row.ID {
		t.Fatalf("again = %+v", again[0])
	}
}

func TestAddAliasRules(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	g := groupIDs(t, h, u)
	a := mustExercise(t, h, u, NewExercise{Name: "Squat", GroupIDs: []int64{g["Legs"]}})
	b := mustExercise(t, h, u, NewExercise{Name: "Leg Press", GroupIDs: []int64{g["Legs"]}})
	tx, _ := h.db.BeginTx(ctx, nil)
	defer tx.Rollback()
	if made, err := addAliasTx(ctx, tx, u, a.ID, nil, "squat"); err != nil || made {
		t.Fatalf("own name: %v %v", made, err)
	}
	if _, err := addAliasTx(ctx, tx, u, a.ID, nil, "Leg Press"); err == nil {
		t.Fatal("another exercise's name accepted")
	}
	if made, err := addAliasTx(ctx, tx, u, b.ID, nil, "Sled"); err != nil || !made {
		t.Fatal(err)
	}
	if made, err := addAliasTx(ctx, tx, u, b.ID, nil, "sled"); err != nil || made {
		t.Fatalf("repeat: %v %v", made, err)
	}
	if _, err := addAliasTx(ctx, tx, u, a.ID, nil, "Sled"); err == nil {
		t.Fatal("another exercise's alias accepted")
	}
	if _, err := addAliasTx(ctx, tx, u, 9999, nil, "Nope"); err == nil {
		t.Fatal("unknown exercise accepted")
	}
	if _, err := addAliasTx(ctx, tx, u, a.ID, nil, "  "); err == nil {
		t.Fatal("blank accepted")
	}
}

func TestMatchNamesIsTenantScoped(t *testing.T) {
	ctx := context.Background()
	h := newTestDBHandle(t)
	u := addTestUser(t, ctx, h, "one")
	v := addTestUser(t, ctx, h, "two")
	mustExercise(t, h, v, NewExercise{Name: "Bench Press", GroupIDs: []int64{groupIDs(t, h, v)["Chest"]}})
	got, _ := MatchNames(ctx, h.db, u, []string{"Bench Press", "bench-press"})
	if got[0].Kind != MatchNew || got[1].Kind != MatchNew {
		t.Fatalf("another user's exercise matched: %+v", got)
	}
}
