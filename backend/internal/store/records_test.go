package store

import (
	"fmt"
	"strings"
	"testing"
)

// prs renders PRs compactly: "scope kind value(prev)[@weight]".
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
	if got, want := f.prsOf(t, w2), "exercise heaviest 10500(10000), exercise best_e1rm 12250(11666), variant heaviest 10500(10000), variant best_e1rm 12250(11666)"; got != want {
		t.Fatalf("w2\n got %s\nwant %s", got, want)
	}
	if got, want := f.prsOf(t, w3), "exercise best_e1rm 12666(12250), exercise most_reps 8(5)@10000, variant best_e1rm 12666(12250), variant most_reps 8(5)@10000"; got != want {
		t.Fatalf("w3\n got %s\nwant %s", got, want)
	}
	// Deleting w2 recomputes: w3's e1RM still beats w1; nothing else changes.
	if err := DeleteWorkout(f.ctx, f.h.db, f.u, w2.ID); err != nil {
		t.Fatal(err)
	}
	if got, want := f.prsOf(t, w3), "exercise best_e1rm 12666(11666), exercise most_reps 8(5)@10000, variant best_e1rm 12666(11666), variant most_reps 8(5)@10000"; got != want {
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
	for _, want := range []string{"exercise heaviest 3500(5000)", "exercise most_reps 9(8)@5000", "exercise most_reps 12(10)@0"} {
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
	if len(ps) != 6 {
		t.Fatalf("prs = %s", got)
	}
}

func TestPRsExerciseScopeAcrossVariants(t *testing.T) {
	f := newAnalyticsFixture(t)
	f.workoutWith(t, "2026-11-02", done{f.v1, []NewSet{segs(reps(9500, 10))}})
	w := f.workoutWith(t, "2026-11-04", done{f.v2, []NewSet{segs(reps(9600, 10))}})
	ps, _ := WorkoutPRs(f.ctx, f.h.db, f.u, w.ID)
	// v2's first time is its baseline; across the exercise it beats v1.
	if got, want := prs(ps), "exercise heaviest 9600(9500), exercise best_e1rm 12800(12666)"; got != want {
		t.Fatalf("got %s\nwant %s", got, want)
	}
	if ps[0].VariantID != nil || ps[0].VariantLabel != nil || ps[0].ExerciseName != "Curl" {
		t.Fatalf("exercise PR = %+v", ps[0])
	}
	// The summary, history count and exercise overview agree.
	sm, err := GetSummary(f.ctx, f.h.db, f.u, w.ID)
	if err != nil || len(sm.NewPRs) != 2 || sm.Totals.Volume != 96000 {
		t.Fatalf("summary = %+v, %v", sm, err)
	}
	h, _ := ListWorkouts(f.ctx, f.h.db, f.u, HistoryFilter{})
	if h.Items[0].ID != w.ID || h.Items[0].PRCount != 2 || h.Items[1].PRCount != 0 {
		t.Fatalf("history = %+v", h.Items)
	}
	pg, _ := GetExercisePage(f.ctx, f.h.db, f.u, f.curl.ID)
	if len(pg.Overview.PRs) != 2 {
		t.Fatalf("overview prs = %s", prs(pg.Overview.PRs))
	}
	cur := f.start(t, false, "2026-11-05")
	_, err = GetSummary(f.ctx, f.h.db, f.u, cur.ID)
	wantRule(t, err, "workout_not_finished")
	if _, err := GetSummary(f.ctx, f.h.db, f.other, w.ID); err != ErrNotFound {
		t.Fatalf("other user = %v", err)
	}
}

func TestPRVariantLabel(t *testing.T) {
	f := newAnalyticsFixture(t)
	f.workoutWith(t, "2026-11-02", done{f.v2, []NewSet{segs(reps(2000, 12))}})
	w := f.workoutWith(t, "2026-11-04", done{f.v2, []NewSet{segs(reps(2500, 12))}})
	ps, _ := WorkoutPRs(f.ctx, f.h.db, f.u, w.ID)
	var label string
	for _, p := range ps {
		if p.Scope == ScopeVariant && p.VariantLabel != nil {
			label = *p.VariantLabel
		}
	}
	if label != "Incline · 3x12" {
		t.Fatalf("label = %q", label)
	}
}
