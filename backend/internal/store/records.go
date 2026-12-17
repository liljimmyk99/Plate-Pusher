package store

import (
	"context"
	"database/sql"
	"strings"
)

// Personal records (use case 11), computed from the log on every read so
// editing or deleting a workout recomputes them. A PR strictly beats every
// earlier finished workout (by date, then start time) of the same variant or
// exercise; the first time is the baseline, not a PR.

// PR kinds and scopes.
const (
	PRHeaviest    = "heaviest"
	PRMostReps    = "most_reps"
	PRBestE1RM    = "best_e1rm"
	ScopeVariant  = "variant"
	ScopeExercise = "exercise"
)

// PR is one personal record set in a workout.
type PR struct {
	Kind, Scope  string
	ExerciseID   int64
	ExerciseName string
	Load         string
	VariantID    *int64
	VariantLabel *string
	WorkoutID    int64
	Date         string
	Value        int64
	Weight       *int64 // most_reps only
	Previous     int64
}

// prCandidatesSQL is each workout's best per scope, kind (and weight, for
// most_reps). It takes the user id once per UNION branch (six times).
// Only weight × reps segments with at least one rep, or done to failure with
// the count not recorded (those count for heaviest only).
func prCandidatesSQL() string {
	facts := `(SELECT * FROM (` + segFactsSQL + `) WHERE tracking = 'weight_reps' AND (reps >= 1 OR (reps IS NULL AND to_failure = 1)))`
	best := `CASE WHEN MIN(load) = 'assisted' THEN MIN(weight) ELSE MAX(weight) END`
	cols := `MIN(exercise_id) AS exercise_id, workout_id, MIN(date) AS date, MIN(started_at) AS started_at, MIN(load) AS load`
	return `
	SELECT 'variant' AS scope, variant_id AS sid, variant_id, 'heaviest' AS kind, NULL AS weight_key, ` + best + ` AS value, ` + cols + `
	  FROM ` + facts + ` GROUP BY variant_id, workout_id
	UNION ALL
	SELECT 'exercise', exercise_id, NULL, 'heaviest', NULL, ` + best + `, ` + cols + `
	  FROM ` + facts + ` GROUP BY exercise_id, workout_id
	UNION ALL
	SELECT 'variant', variant_id, variant_id, 'best_e1rm', NULL, MAX(` + e1rmSQL + `), ` + cols + `
	  FROM ` + facts + ` WHERE load <> 'assisted' GROUP BY variant_id, workout_id HAVING MAX(` + e1rmSQL + `) IS NOT NULL
	UNION ALL
	SELECT 'exercise', exercise_id, NULL, 'best_e1rm', NULL, MAX(` + e1rmSQL + `), ` + cols + `
	  FROM ` + facts + ` WHERE load <> 'assisted' GROUP BY exercise_id, workout_id HAVING MAX(` + e1rmSQL + `) IS NOT NULL
	UNION ALL
	SELECT 'variant', variant_id, variant_id, 'most_reps', weight, MAX(reps), ` + cols + `
	  FROM ` + facts + ` WHERE reps IS NOT NULL GROUP BY variant_id, workout_id, weight
	UNION ALL
	SELECT 'exercise', exercise_id, NULL, 'most_reps', weight, MAX(reps), ` + cols + `
	  FROM ` + facts + ` WHERE reps IS NOT NULL GROUP BY exercise_id, workout_id, weight`
}

// prEventsSQL selects every PR event, with names, filtered by where (on the
// columns workout_id, exercise_id, variant_id, scope). It takes the user id
// six times, then where's arguments.
func prEventsSQL(where string) string {
	return `WITH cand AS (` + prCandidatesSQL() + `),
	ev AS (
	  SELECT c.*,
	         CASE WHEN c.load = 'assisted' AND c.kind = 'heaviest' THEN MIN(c.value) OVER w ELSE MAX(c.value) OVER w END AS previous
	    FROM cand c
	  WINDOW w AS (PARTITION BY c.scope, c.sid, c.kind, c.weight_key ORDER BY c.date, c.started_at, c.workout_id
	               ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING))
	SELECT ev.kind, ev.scope, ev.exercise_id, x.name, ev.load, ev.variant_id,
	       CASE WHEN ev.variant_id IS NULL THEN NULL ELSE ` + variationNameSQL("va") + ` || ' · ' || v.scheme_key END,
	       ev.workout_id, ev.date, ev.value, ev.weight_key, ev.previous
	  FROM ev
	  JOIN exercises x ON x.id = ev.exercise_id
	  LEFT JOIN variants v ON v.id = ev.variant_id
	  LEFT JOIN variations va ON va.id = v.variation_id
	 WHERE ev.previous IS NOT NULL
	   AND CASE WHEN ev.load = 'assisted' AND ev.kind = 'heaviest' THEN ev.value < ev.previous ELSE ev.value > ev.previous END
	   AND (` + where + `)
	 ORDER BY ev.date DESC, ev.started_at DESC, ev.workout_id DESC,
	          CASE ev.scope WHEN 'exercise' THEN 0 ELSE 1 END, x.name, ev.variant_id,
	          CASE ev.kind WHEN 'heaviest' THEN 0 WHEN 'best_e1rm' THEN 1 ELSE 2 END, ev.weight_key DESC`
}

// listPRs runs prEventsSQL with a filter and an optional limit (0: none).
func listPRs(ctx context.Context, q queryer, userID int64, where string, limit int, args ...any) ([]PR, error) {
	query := prEventsSQL(where)
	all := []any{userID, userID, userID, userID, userID, userID}
	all = append(all, args...)
	if limit > 0 {
		query += ` LIMIT ?`
		all = append(all, limit)
	}
	rows, err := q.QueryContext(ctx, query, all...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PR{}
	for rows.Next() {
		var p PR
		var vid, weight sql.NullInt64
		var label sql.NullString
		if err := rows.Scan(&p.Kind, &p.Scope, &p.ExerciseID, &p.ExerciseName, &p.Load, &vid, &label,
			&p.WorkoutID, &p.Date, &p.Value, &weight, &p.Previous); err != nil {
			return nil, err
		}
		p.VariantID, p.VariantLabel, p.Weight = nullInt(vid), nullStr(label), nullInt(weight)
		out = append(out, p)
	}
	return out, rows.Err()
}

// RecentPRs lists the newest PRs (at most limit, 1–100; default 20).
func RecentPRs(ctx context.Context, db *sql.DB, userID int64, limit int) ([]PR, error) {
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	return listPRs(ctx, db, userID, "1 = 1", limit)
}

// WorkoutPRs lists the PRs set in one workout, exercise-wide ones first.
func WorkoutPRs(ctx context.Context, q queryer, userID, workoutID int64) ([]PR, error) {
	return listPRs(ctx, q, userID, "ev.workout_id = ?", 0, workoutID)
}

// prCounts counts the PRs of each of the given workouts.
func prCounts(ctx context.Context, q queryer, userID int64, workoutIDs []int64) (map[int64]int64, error) {
	out := map[int64]int64{}
	if len(workoutIDs) == 0 {
		return out, nil
	}
	args := make([]any, len(workoutIDs))
	for i, id := range workoutIDs {
		args[i] = id
	}
	prs, err := listPRs(ctx, q, userID, "ev.workout_id IN ("+strings.TrimSuffix(strings.Repeat("?, ", len(args)), ", ")+")", 0, args...)
	if err != nil {
		return nil, err
	}
	for _, p := range prs {
		out[p.WorkoutID]++
	}
	return out, nil
}

// exercisePRs lists the 10 most recent PRs of an exercise (both scopes).
func exercisePRs(ctx context.Context, q queryer, userID, exerciseID int64) ([]PR, error) {
	return listPRs(ctx, q, userID, "ev.exercise_id = ?", 10, exerciseID)
}
