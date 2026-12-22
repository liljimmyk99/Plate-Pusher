package store

import (
	"context"
	"database/sql"
	"strings"
)

// Personal records (use case 11), computed from the log on every read so
// editing or deleting a workout recomputes them. A PR strictly beats every
// earlier finished workout (by date, then start time) of the same variant or
// variation; the first time is the baseline, not a PR. Nothing combines
// variations (root AGENTS.md §6, use case 11). A lift that beats both its
// variant's and its variation's best is one PR, the variation-wide one.

// PR kinds and scopes.
const (
	PRHeaviest     = "heaviest"
	PRMostReps     = "most_reps"
	PRBestE1RM     = "best_e1rm"
	ScopeVariant   = "variant"
	ScopeVariation = "variation"
)

// PR is one personal record set in a workout.
type PR struct {
	Kind, Scope        string
	ExerciseID         int64
	ExerciseName       string
	VariationID        int64
	DisplayName        string  // displayNameSQL
	ShownVariationName *string // shownNameSQL
	Load               string
	VariantID          *int64
	VariantLabel       *string
	WorkoutID          int64
	Date               string
	Value              int64
	Weight             *int64 // most_reps only
	Previous           int64
}

// prCandidatesSQL returns the SQL for each workout's best per scope, kind (and
// weight, for most_reps). It takes the user id once per UNION branch (six
// times). Only weight × reps segments with at least one rep, or done to
// failure with the count not recorded (those count for heaviest only).
func prCandidatesSQL() string {
	facts := `(SELECT * FROM (` + segFactsSQL + `) WHERE tracking = 'weight_reps' AND (reps >= 1 OR (reps IS NULL AND to_failure = 1)))`
	best := `CASE WHEN MIN(load) = 'assisted' THEN MIN(weight) ELSE MAX(weight) END`
	cols := `MIN(exercise_id) AS exercise_id, MIN(variation_id) AS variation_id, workout_id, MIN(date) AS date, MIN(started_at) AS started_at, MIN(load) AS load`
	return `
	SELECT 'variant' AS scope, variant_id AS sid, variant_id, 'heaviest' AS kind, NULL AS weight_key, ` + best + ` AS value, ` + cols + `
	  FROM ` + facts + ` GROUP BY variant_id, workout_id
	UNION ALL
	SELECT 'variation', variation_id, NULL, 'heaviest', NULL, ` + best + `, ` + cols + `
	  FROM ` + facts + ` GROUP BY variation_id, workout_id
	UNION ALL
	SELECT 'variant', variant_id, variant_id, 'best_e1rm', NULL, MAX(` + e1rmSQL + `), ` + cols + `
	  FROM ` + facts + ` WHERE load <> 'assisted' GROUP BY variant_id, workout_id HAVING MAX(` + e1rmSQL + `) IS NOT NULL
	UNION ALL
	SELECT 'variation', variation_id, NULL, 'best_e1rm', NULL, MAX(` + e1rmSQL + `), ` + cols + `
	  FROM ` + facts + ` WHERE load <> 'assisted' GROUP BY variation_id, workout_id HAVING MAX(` + e1rmSQL + `) IS NOT NULL
	UNION ALL
	SELECT 'variant', variant_id, variant_id, 'most_reps', weight, MAX(reps), ` + cols + `
	  FROM ` + facts + ` WHERE reps IS NOT NULL GROUP BY variant_id, workout_id, weight
	UNION ALL
	SELECT 'variation', variation_id, NULL, 'most_reps', weight, MAX(reps), ` + cols + `
	  FROM ` + facts + ` WHERE reps IS NOT NULL GROUP BY variation_id, workout_id, weight`
}

// prEventsSQL returns the SQL selecting every PR event, with names, filtered
// by where (on the columns workout_id, exercise_id, variation_id, variant_id,
// scope). It takes the user id six times, then where's arguments.
func prEventsSQL(where string) string {
	return `WITH cand AS (` + prCandidatesSQL() + `),
	ev AS (
	  SELECT c.*,
	         CASE WHEN c.load = 'assisted' AND c.kind = 'heaviest' THEN MIN(c.value) OVER w ELSE MAX(c.value) OVER w END AS previous
	    FROM cand c
	  WINDOW w AS (PARTITION BY c.scope, c.sid, c.kind, c.weight_key ORDER BY c.date, c.started_at, c.workout_id
	               ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)),
	hit AS (
	  SELECT ev.*,
	         MAX(ev.scope = 'variation') OVER (PARTITION BY ev.variation_id, ev.workout_id, ev.kind, ev.weight_key, ev.value) AS in_variation
	    FROM ev
	   WHERE ev.previous IS NOT NULL
	     AND CASE WHEN ev.load = 'assisted' AND ev.kind = 'heaviest' THEN ev.value < ev.previous ELSE ev.value > ev.previous END)
	SELECT ev.kind, ev.scope, ev.exercise_id, x.name, ev.variation_id, ` + displayNameSQL("x", "va") + `, ` + shownNameSQL("va") + `,
	       ev.load, ev.variant_id,
	       CASE WHEN ev.variant_id IS NULL THEN NULL ELSE v.scheme_key END,
	       ev.workout_id, ev.date, ev.value, ev.weight_key, ev.previous
	  FROM hit ev
	  JOIN exercises x ON x.id = ev.exercise_id
	  JOIN variations va ON va.id = ev.variation_id
	  LEFT JOIN variants v ON v.id = ev.variant_id
	 WHERE NOT (ev.scope = 'variant' AND ev.in_variation)
	   AND (` + where + `)
	 ORDER BY ev.date DESC, ev.started_at DESC, ev.workout_id DESC,
	          CASE ev.scope WHEN 'variation' THEN 0 ELSE 1 END, x.name, va.sort_order, va.id, ev.variant_id,
	          CASE ev.kind WHEN 'heaviest' THEN 0 WHEN 'best_e1rm' THEN 1 ELSE 2 END, ev.weight_key DESC`
}

// listPRs returns the PRs prEventsSQL finds, newest first. ctx cancels the
// query, q is the database or a transaction, and userID is the owner. where is
// its filter, args are where's arguments, and limit caps the rows (0: none).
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
		var label, shown sql.NullString
		if err := rows.Scan(&p.Kind, &p.Scope, &p.ExerciseID, &p.ExerciseName, &p.VariationID, &p.DisplayName, &shown, &p.Load, &vid, &label,
			&p.WorkoutID, &p.Date, &p.Value, &weight, &p.Previous); err != nil {
			return nil, err
		}
		p.VariantID, p.VariantLabel, p.Weight, p.ShownVariationName = nullInt(vid), nullStr(label), nullInt(weight), nullStr(shown)
		out = append(out, p)
	}
	return out, rows.Err()
}

// RecentPRs returns the newest PRs (at most limit, 1–100; default 20). ctx
// cancels the work, db is the database and userID is the signed-in user.
func RecentPRs(ctx context.Context, db *sql.DB, userID int64, limit int) ([]PR, error) {
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	return listPRs(ctx, db, userID, "1 = 1", limit)
}

// WorkoutPRs returns the PRs set in the workout workoutID, variation-wide ones
// first. ctx cancels the query, q is the database or a transaction, and userID
// is the owner.
func WorkoutPRs(ctx context.Context, q queryer, userID, workoutID int64) ([]PR, error) {
	return listPRs(ctx, q, userID, "ev.workout_id = ?", 0, workoutID)
}

// prCounts returns how many PRs each of the workouts in workoutIDs has, by
// workout id; those with none are missing. ctx cancels the query, q is the
// database or a transaction, and userID is the owner.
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

// variationPRs returns the 10 most recent PRs of each variation of the
// exercise exerciseID (both scopes), newest first, by variation id, in one
// query. ctx cancels the query, q is the database or a transaction, and userID
// is the owner.
func variationPRs(ctx context.Context, q queryer, userID, exerciseID int64) (map[int64][]PR, error) {
	all, err := listPRs(ctx, q, userID, "ev.exercise_id = ?", 0, exerciseID)
	if err != nil {
		return nil, err
	}
	out := map[int64][]PR{}
	for _, p := range all {
		if len(out[p.VariationID]) < 10 {
			out[p.VariationID] = append(out[p.VariationID], p)
		}
	}
	return out, nil
}
