package store

import (
	"fmt"
	"strings"
	"testing"
)

// prs returns ps written compactly, separated by commas: "scope kind
// value(prev)[@weight]".
func prs(ps []PR) string {
	var b []string
	for _, p := range ps {
		s := fmt.Sprintf("%s %s %d(%d)", p.Scope, p.Kind, p.Value, p.Previous)
		if p.Weight != nil {
			s += fmt.Sprintf("@%d", *p.Weight)
		}
		b = append(b, s)
	}
	return strings.Join(b, ", ")
}

// prsOf returns the PRs of the workout w, written by prs. An error fails t.
func (f *analyticsFixture) prsOf(t *testing.T, w Workout) string {
	t.Helper()
	ps, err := WorkoutPRs(f.ctx, f.h.db, f.u, w.ID)
	if err != nil {
		t.Fatal(err)
	}
	return prs(ps)
}

func TestPRsWeighted(t *testing.T) {
	f := newAnalyticsFixture(t)
	w1 := f.workoutWith(t, "2026-11-02", done{f.bench, []NewSet{segs(reps(10000, 5))}})
	w2 := f.workoutWith(t, "2026-11-04", done{f.bench, []NewSet{segs(reps(10500, 5))}})
	w3 := f.workoutWith(t, "2026-11-06", done{f.bench, []NewSet{segs(reps(10000, 8))}})
	if got := f.prsOf(t, w1); got != "" {
		t.Fatalf("baseline = %q", got)
	}
	// 10500 × 35/30 = 12250 over 11666; reps at 10500 are a baseline.
	if got, want := f.prsOf(t, w2), "variation heaviest 10500(10000), variation best_e1rm 12250(11666)"; got != want {
		t.Fatalf("w2\n got %s\nwant %s", got, want)
	}
	if got, want := f.prsOf(t, w3), "variation best_e1rm 12666(12250), variation most_reps 8(5)@10000"; got != want {
		t.Fatalf("w3\n got %s\nwant %s", got, want)
	}
	// Deleting w2 recomputes: w3's e1RM still beats w1; nothing else changes.
	if err := DeleteWorkout(f.ctx, f.h.db, f.u, w2.ID); err != nil {
		t.Fatal(err)
	}
	if got, want := f.prsOf(t, w3), "variation best_e1rm 12666(11666), variation most_reps 8(5)@10000"; got != want {
		t.Fatalf("after delete\n got %s\nwant %s", got, want)
	}
	// Editing the set down to 10000 × 5 removes w3's PRs.
	set := w3.Entries[0].Sets[0]
	if _, err := UpdateSet(f.ctx, f.h.db, f.u, w3.ID, w3.Entries[0].ID, set.ID, []Segment{reps(10000, 5)}); err != nil {
		t.Fatal(err)
	}
	if got := f.prsOf(t, w3); got != "" {
		t.Fatalf("after edit = %q", got)
	}
	recent, err := RecentPRs(f.ctx, f.h.db, f.u, 0)
	if err != nil || len(recent) != 0 {
		t.Fatalf("recent = %v, %v", prs(recent), err)
	}
}

func TestPRsAssistedBodyweightDuration(t *testing.T) {
	f := newAnalyticsFixture(t)
	f.workoutWith(t, "2026-11-02",
		done{f.pullup, []NewSet{segs(reps(5000, 8))}},
		done{f.dips, []NewSet{segs(reps(0, 10))}},
		done{f.plank, []NewSet{segs(secs(60))}})
	w := f.workoutWith(t, "2026-11-04",
		done{f.pullup, []NewSet{segs(reps(3500, 6)), segs(reps(5000, 9))}},
		done{f.dips, []NewSet{segs(reps(0, 12))}},
		done{f.plank, []NewSet{segs(secs(90))}})
	got := f.prsOf(t, w)
	// Less assistance is the heaviest-weight PR; more reps at the same assistance; no e1RM; BW reps; no duration PRs.
	for _, want := range []string{"variation heaviest 3500(5000)", "variation most_reps 9(8)@5000", "variation most_reps 12(10)@0"} {
		if !strings.Contains(got, want) {
			t.Fatalf("missing %q in %s", want, got)
		}
	}
	ps, _ := WorkoutPRs(f.ctx, f.h.db, f.u, w.ID)
	for _, p := range ps {
		if p.Load == LoadAssisted && p.Kind == PRBestE1RM {
			t.Fatalf("assisted e1RM PR: %+v", p)
		}
		if p.ExerciseName == "Plank" {
			t.Fatalf("duration PR: %+v", p)
		}
	}
	if len(ps) != 3 {
		t.Fatalf("prs = %s", got)
	}
	// The exercise page keeps the inverted best and has no est. 1RM.
	pg, err := GetExercisePage(f.ctx, f.h.db, f.u, f.pullup.ExerciseID, "2026-11-04")
	if err != nil {
		t.Fatal(err)
	}
	st := pg.VariationStats[f.pullup.VariationID]
	if len(st.E1RMSeries) != 0 || st.BestE1RM != nil || len(st.PRs) != 2 || st.PRs[0].Kind != PRHeaviest || st.PRs[0].Value != 3500 {
		t.Fatalf("assisted variation = %+v", st)
	}
	if vs := pg.VariantStats; len(vs) != 1 || p64(vs[0].BestWeight) != "3500" || vs[0].BestE1RM != nil {
		t.Fatalf("assisted variant = %+v", vs)
	}
}

// A scheme's own best is still a PR when another scheme of the variation holds the variation's.
func TestPRsVariantOnly(t *testing.T) {
	f := newAnalyticsFixture(t)
	light := mustVariant(t, f.h, f.u, straight(f.std, 4, 8, 5000))
	f.workoutWith(t, "2026-11-02", done{f.v1, []NewSet{segs(reps(9500, 10))}}, done{light, []NewSet{segs(reps(5000, 8))}})
	w := f.workoutWith(t, "2026-11-04", done{light, []NewSet{segs(reps(5500, 8))}})
	if got, want := f.prsOf(t, w), "variant heaviest 5500(5000), variant best_e1rm 6966(6333)"; got != want {
		t.Fatalf("got %s\nwant %s", got, want)
	}
	if ps, _ := WorkoutPRs(f.ctx, f.h.db, f.u, w.ID); ps[0].VariantLabel == nil || *ps[0].VariantLabel != "4x8" {
		t.Fatalf("variant PR = %+v", ps[0])
	}
}

func TestPRsVariationScopeNeverMixesVariations(t *testing.T) {
	f := newAnalyticsFixture(t)
	other := mustVariant(t, f.h, f.u, straight(f.std, 4, 8, 9500)) // Standard, another scheme
	f.workoutWith(t, "2026-11-02", done{f.v1, []NewSet{segs(reps(9500, 10))}})
	// Incline (f.v2) beats Standard's numbers, but it is another variation: only baselines.
	wi := f.workoutWith(t, "2026-11-03", done{f.v2, []NewSet{segs(reps(9600, 10))}})
	if got := f.prsOf(t, wi); got != "" {
		t.Fatalf("incline mixed with standard: %s", got)
	}
	w := f.workoutWith(t, "2026-11-04", done{other, []NewSet{segs(reps(9600, 10))}})
	ps, _ := WorkoutPRs(f.ctx, f.h.db, f.u, w.ID)
	// other's first time is its baseline; across the Standard variation it beats v1.
	if got, want := prs(ps), "variation heaviest 9600(9500), variation best_e1rm 12800(12666)"; got != want {
		t.Fatalf("got %s\nwant %s", got, want)
	}
	if p := ps[0]; p.VariantID != nil || p.VariantLabel != nil || p.ExerciseName != "Curl" || p.VariationID != f.std ||
		p.DisplayName != "Curl · Standard" || p.ShownVariationName == nil || *p.ShownVariationName != "Standard" {
		t.Fatalf("variation PR = %+v", p)
	}
	// The summary, history count and exercise page agree.
	sm, err := GetSummary(f.ctx, f.h.db, f.u, w.ID)
	if err != nil || len(sm.NewPRs) != 2 || sm.Totals.Volume != 96000 {
		t.Fatalf("summary = %+v, %v", sm, err)
	}
	h, _ := ListWorkouts(f.ctx, f.h.db, f.u, HistoryFilter{})
	if h.Items[0].ID != w.ID || h.Items[0].PRCount != 2 || h.Items[1].PRCount != 0 {
		t.Fatalf("history = %+v", h.Items)
	}
	pg, _ := GetExercisePage(f.ctx, f.h.db, f.u, f.curl.ID, "2026-11-04")
	if got := pg.VariationStats[f.std]; len(got.PRs) != 2 || got.PRs[0].VariationID != f.std {
		t.Fatalf("standard prs = %s", prs(got.PRs))
	}
	if got := pg.VariationStats[f.inc]; len(got.PRs) != 0 || p64(got.BestE1RM) != "12800" {
		t.Fatalf("incline = %+v", got)
	}
	cur := f.start(t, false, "2026-11-05")
	_, err = GetSummary(f.ctx, f.h.db, f.u, cur.ID)
	wantRule(t, err, "workout_not_finished")
	if _, err := GetSummary(f.ctx, f.h.db, f.other, w.ID); err != ErrNotFound {
		t.Fatalf("other user = %v", err)
	}
}
