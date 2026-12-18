package store

import (
	"bytes"
	"context"
	"encoding/json"
	"regexp"
	"strings"
	"testing"
)

type backupDoc struct {
	Version       int              `json:"version"`
	ExportedAt    string           `json:"exported_at"`
	MuscleGroups  []map[string]any `json:"muscle_groups"`
	Exercises     []backupExercise `json:"exercises"`
	Supersets     []backupSuperset `json:"supersets"`
	RoutineGroups []map[string]any `json:"routine_groups"`
	Routines      []backupRoutine  `json:"routines"`
	Workouts      []backupWorkout  `json:"workouts"`
}

func TestBackupHoldsEverythingTheUserOwns(t *testing.T) {
	ctx := context.Background()
	f := newImportFixture(t)
	other := addTestUser(t, ctx, f.h, "two")
	og := groupIDs(t, f.h, other)
	mustExercise(t, f.h, other, NewExercise{Name: "Someone Else's Lift", GroupIDs: []int64{og["Legs"]}})

	// An import (alias, new exercise, a superset, drop set, duration) ...
	rec := upload(t, f.h, f.u, importFile)
	if _, err := CommitImport(ctx, f.h.db, f.u, rec.ID, ImportCommit{Resolutions: allResolutions(f)}); err != nil {
		t.Fatal(err)
	}
	// ... a target change (history row), a routine in a group, and a workout in progress.
	vs, _ := ListVariants(ctx, f.h.db, f.u, f.bench.ID, false)
	if _, err := UpdateVariantTarget(ctx, f.h.db, f.u, vs[0].ID, TargetPatch{Weight: ptr64(12500)}); err != nil {
		t.Fatal(err)
	}
	grp, err := CreateRoutineGroup(ctx, f.h.db, f.u, "Push")
	if err != nil {
		t.Fatal(err)
	}
	routine, err := CreateRoutine(ctx, f.h.db, f.u, NewRoutine{Name: "Push A", GroupID: &grp.ID})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := ReplaceRoutineItems(ctx, f.h.db, f.u, routine.ID, []ItemInput{{VariantID: &vs[0].ID}}); err != nil {
		t.Fatal(err)
	}
	if _, err := StartWorkout(ctx, f.h.db, f.u, &routine.ID, "2025-04-02"); err != nil {
		t.Fatal(err)
	}

	before := snapshot(t, f.h.db)
	var buf bytes.Buffer
	if err := WriteBackup(ctx, f.h.db, f.u, &buf); err != nil {
		t.Fatal(err)
	}
	if snapshot(t, f.h.db) != before {
		t.Fatal("the backup changed data")
	}

	var doc backupDoc
	dec := json.NewDecoder(bytes.NewReader(buf.Bytes()))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&doc); err != nil {
		t.Fatalf("not valid backup JSON: %v\n%s", err, buf.String())
	}
	if doc.Version != 2 || doc.ExportedAt == "" || len(doc.MuscleGroups) != 6 || len(doc.RoutineGroups) != 1 || len(doc.Routines) != 1 {
		t.Fatalf("doc = %+v", doc)
	}
	// Exercises: the user's own, with variations, variants, targets and aliases.
	byName := map[string]backupExercise{}
	for _, e := range doc.Exercises {
		byName[e.Name] = e
	}
	if _, ok := byName["Someone Else's Lift"]; ok {
		t.Fatal("another user's exercise in the backup")
	}
	bench := byName["Bench Press"]
	if len(bench.Aliases) != 1 || bench.Aliases[0].Alias != "Bench-Press" || len(bench.Variations) != 1 || bench.GroupIDs[0] != f.g["Chest"] ||
		bench.Variations[0].Name != nil || bench.Variations[0].Tracking != TrackingWeightReps {
		t.Fatalf("bench = %+v", bench)
	}
	if len(bench.Variants) != 1 || len(bench.Variants[0].Targets) != 2 || *bench.Variants[0].TargetWeight != 12500 || *bench.Variants[0].Targets[1].TargetWeight != 12500 {
		t.Fatalf("bench variants = %+v", bench.Variants)
	}
	hammer := byName["Hammer Curl"]
	var drop *backupVariant
	for i := range hammer.Variants {
		if hammer.Variants[i].Style == "drop" {
			drop = &hammer.Variants[i]
		}
	}
	if drop == nil || len(drop.Steps) != 3 || drop.Steps[0].TargetWeight != 4000 || drop.Targets[0].StepWeights == nil || len(*drop.Targets[0].StepWeights) != 3 {
		t.Fatalf("drop variant = %+v", hammer.Variants)
	}
	if len(doc.Supersets) != 1 || len(doc.Supersets[0].MemberVariantIDs) != 2 {
		t.Fatalf("supersets = %+v", doc.Supersets)
	}
	if len(doc.Routines[0].Items) != 1 || doc.Routines[0].GroupID == nil {
		t.Fatalf("routine = %+v", doc.Routines[0])
	}
	// Every workout, finished or not, with its sets, rounds and segments.
	if len(doc.Workouts) != 3 {
		t.Fatalf("workouts = %d", len(doc.Workouts))
	}
	var sets, segments, inProgress, rounds int
	for _, w := range doc.Workouts {
		if w.FinishedAt == nil {
			inProgress++
		}
		for _, e := range w.Entries {
			for _, s := range e.Sets {
				sets++
				segments += len(s.Segments)
				if s.RoundNumber != nil {
					rounds++
				}
			}
		}
	}
	var wantSets, wantSegs int
	f.h.db.QueryRow(`SELECT count(*) FROM logged_sets WHERE user_id = ?`, f.u).Scan(&wantSets)
	f.h.db.QueryRow(`SELECT count(*) FROM set_segments g JOIN logged_sets s ON s.id = g.logged_set_id WHERE s.user_id = ?`, f.u).Scan(&wantSegs)
	if sets != wantSets || segments != wantSegs || inProgress != 1 || rounds != 6 {
		t.Fatalf("sets %d/%d segments %d/%d inProgress %d rounds %d", sets, wantSets, segments, wantSegs, inProgress, rounds)
	}

	// Integers only: no weight or duration is written with a decimal point or as a string.
	if regexp.MustCompile(`"(weight|target_weight|reps|seconds|target_seconds)":\s*(-?\d+\.\d|")`).Match(buf.Bytes()) {
		t.Fatal("a weight, rep count or duration is not a plain integer")
	}
	if !strings.Contains(buf.String(), `"weight":13500`) {
		t.Fatal("expected raw hundredths of a pound (135 lb = 13500)")
	}
	// Nothing about credentials.
	low := strings.ToLower(buf.String())
	for _, bad := range []string{"password", "token", "session", "hash"} {
		if strings.Contains(low, bad) {
			t.Fatalf("backup mentions %q", bad)
		}
	}
	// An empty account still produces a valid file with every section present.
	var empty bytes.Buffer
	if err := WriteBackup(ctx, f.h.db, other, &empty); err != nil {
		t.Fatal(err)
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(empty.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"version", "exported_at", "muscle_groups", "exercises", "supersets", "routine_groups", "routines", "workouts"} {
		if _, ok := raw[k]; !ok {
			t.Fatalf("missing %s", k)
		}
	}
	if string(raw["workouts"]) != "[]" && strings.TrimSpace(string(raw["workouts"])) != "[]" {
		t.Fatalf("workouts = %s", raw["workouts"])
	}
}
