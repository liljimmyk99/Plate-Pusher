package store

import (
	"context"
	"database/sql"
	"strconv"
	"strings"
)

// Progression (use cases 11 and 16): per-variant working weight, estimated
// 1RM and target load over time, and the exercise page's overview.

// e1rmSQL is a segment's estimated 1RM (Epley), in hundredths of a pound:
// weight × (30 + reps) / 30 with integer division (truncated), only for 1–12
// reps and weight above 0, never for assisted exercises. NULL otherwise.
const e1rmSQL = `CASE WHEN load <> 'assisted' AND reps BETWEEN 1 AND 12 AND weight > 0 THEN weight * (30 + reps) / 30 END`

// variantWorkoutSQL is one row per variant per finished workout with a set
// of it: the working weight (heaviest first segment, or the least for
// assisted), the longest duration and the best estimated 1RM. It takes one
// argument, the user id.
const variantWorkoutSQL = `SELECT variant_id, MIN(variation_id) AS variation_id, exercise_id, workout_id, MIN(date) AS date, MIN(started_at) AS started_at,
        MIN(load) AS load,
        CASE WHEN MIN(tracking) = 'duration' THEN NULL
             WHEN MIN(load) = 'assisted' THEN MIN(CASE WHEN position = 1 THEN weight END)
             ELSE MAX(CASE WHEN position = 1 THEN weight END) END AS working_weight,
        MAX(seconds) AS seconds,
        MAX(` + e1rmSQL + `) AS e1rm
   FROM (` + segFactsSQL + `) GROUP BY variant_id, workout_id`

// maxProgressionPoints caps a progression series.
const maxProgressionPoints = 200

// recordTarget appends the variant's current target load to its history. ctx
// cancels the work, q is the database or a transaction, and variantID is the
// variant. It returns the write's error.
func recordTarget(ctx context.Context, q queryer, variantID int64) error {
	_, err := q.ExecContext(ctx,
		`INSERT INTO variant_targets (user_id, variant_id, set_at, target_weight, target_seconds, step_weights)
		 SELECT v.user_id, v.id, ?, v.target_weight, v.target_seconds,
		        (SELECT group_concat(target_weight, ',')
		           FROM (SELECT target_weight FROM variant_steps s WHERE s.variant_id = v.id ORDER BY position))
		   FROM variants v WHERE v.id = ?`, nowTS(), variantID)
	return err
}

// parseWeights returns the integers in s, a comma-separated list
// (variant_targets), or nil when it is empty.
func parseWeights(s sql.NullString) []int64 {
	if !s.Valid || s.String == "" {
		return nil
	}
	parts := strings.Split(s.String, ",")
	out := make([]int64, 0, len(parts))
	for _, p := range parts {
		n, err := strconv.ParseInt(strings.TrimSpace(p), 10, 64)
		if err == nil {
			out = append(out, n)
		}
	}
	return out
}

// ProgressionPoint is one workout on a variant's progression chart.
type ProgressionPoint struct {
	WorkoutID     int64
	Date          string
	WorkingWeight *int64
	StepWeights   []int64
	Seconds       *int64
	E1RM          *int64
	TargetWeight  *int64
	TargetSteps   []int64
	TargetSeconds *int64
}

// VariantProgression is a variant with its progression, oldest first.
type VariantProgression struct {
	Variant       Variant
	LowerIsBetter bool
	Points        []ProgressionPoint
}

// GetVariantProgression returns one point per finished workout with a set of
// the variant (the last 200), with the target in effect when it started. ctx
// cancels the work, db is the database and userID is the signed-in user.
// variantID names the variant; ErrNotFound when it isn't theirs.
func GetVariantProgression(ctx context.Context, db *sql.DB, userID, variantID int64) (VariantProgression, error) {
	v, err := GetVariant(ctx, db, userID, variantID)
	if err != nil {
		return VariantProgression{}, err
	}
	out := VariantProgression{Variant: v, LowerIsBetter: v.Load == LoadAssisted, Points: []ProgressionPoint{}}
	rows, err := db.QueryContext(ctx, `SELECT vw.workout_id, vw.date, vw.working_weight, vw.seconds, vw.e1rm,
	        t.target_weight, t.target_seconds, t.step_weights
	   FROM (`+variantWorkoutSQL+`) vw
	   LEFT JOIN variant_targets t ON t.id = COALESCE(
	        (SELECT id FROM variant_targets WHERE variant_id = vw.variant_id AND set_at <= vw.started_at ORDER BY set_at DESC, id DESC LIMIT 1),
	        (SELECT id FROM variant_targets WHERE variant_id = vw.variant_id ORDER BY set_at, id LIMIT 1))
	  WHERE vw.variant_id = ?
	  ORDER BY vw.date DESC, vw.started_at DESC, vw.workout_id DESC LIMIT ?`, userID, variantID, maxProgressionPoints)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var p ProgressionPoint
		var ww, secs, e1rm, tw, ts sql.NullInt64
		var steps sql.NullString
		if err := rows.Scan(&p.WorkoutID, &p.Date, &ww, &secs, &e1rm, &tw, &ts, &steps); err != nil {
			rows.Close()
			return out, err
		}
		p.WorkingWeight, p.Seconds, p.E1RM = nullInt(ww), nullInt(secs), nullInt(e1rm)
		p.TargetWeight, p.TargetSeconds, p.TargetSteps = nullInt(tw), nullInt(ts), parseWeights(steps)
		out.Points = append(out.Points, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// Oldest first.
	for i, j := 0, len(out.Points)-1; i < j; i, j = i+1, j-1 {
		out.Points[i], out.Points[j] = out.Points[j], out.Points[i]
	}
	if v.Style == "drop" && len(out.Points) > 0 {
		steps, err := firstSetSteps(ctx, db, userID, variantID)
		if err != nil {
			return out, err
		}
		for i := range out.Points {
			out.Points[i].StepWeights = steps[out.Points[i].WorkoutID]
		}
	}
	return out, nil
}

// firstSetSteps returns, per finished workout, the segment weights of the
// variant's first logged set there. ctx cancels the work, db is the database
// and userID is the signed-in user. variantID names the variant. The map's
// keys are workout ids.
func firstSetSteps(ctx context.Context, db *sql.DB, userID, variantID int64) (map[int64][]int64, error) {
	rows, err := db.QueryContext(ctx, `SELECT w.id, g.weight
	   FROM logged_sets l
	   JOIN workout_entries e ON e.id = l.entry_id
	   JOIN workouts w ON w.id = e.workout_id
	   JOIN set_segments g ON g.logged_set_id = l.id
	  WHERE l.user_id = ? AND l.variant_id = ? AND w.finished_at IS NOT NULL
	    AND l.id = (SELECT l2.id FROM logged_sets l2 JOIN workout_entries e2 ON e2.id = l2.entry_id
	                 WHERE e2.workout_id = w.id AND l2.variant_id = l.variant_id
	                 ORDER BY coalesce(l2.round_number, l2.set_number), l2.set_number, l2.id LIMIT 1)
	  ORDER BY w.id, g.position`, userID, variantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64][]int64{}
	for rows.Next() {
		var wid, weight int64
		if err := rows.Scan(&wid, &weight); err != nil {
			return nil, err
		}
		out[wid] = append(out[wid], weight)
	}
	return out, rows.Err()
}

// VariantWorkout is one workout a variant was done in, with its sets.
type VariantWorkout struct {
	WorkoutID   int64
	Date        string
	RoutineName *string
	Sets        []LoggedSet
}

// VariantHistoryPage is one page of a variant's history, newest first.
type VariantHistoryPage struct {
	Items      []VariantWorkout
	NextCursor *string
}

// GetVariantHistory returns finished workouts with a set of the variant,
// newest first, each with that variant's sets. ctx cancels the work, db is the
// database and userID is the signed-in user. variantID names the variant.
// cursor is the previous page's NextCursor (nil for the first page) and limit
// the page size (20 by default, at most 100). It returns ErrNotFound for a
// variant that isn't theirs, or a validation error for a bad cursor.
func GetVariantHistory(ctx context.Context, db *sql.DB, userID, variantID int64, cursor *string, limit int) (VariantHistoryPage, error) {
	if _, err := GetVariant(ctx, db, userID, variantID); err != nil {
		return VariantHistoryPage{}, err
	}
	where := []string{"w.user_id = ?", "w.finished_at IS NOT NULL",
		"EXISTS (SELECT 1 FROM logged_sets l JOIN workout_entries e ON e.id = l.entry_id WHERE e.workout_id = w.id AND l.variant_id = ?)"}
	args := []any{userID, variantID}
	if cursor != nil {
		date, id, ok := strings.Cut(*cursor, "_")
		n, err := strconv.ParseInt(id, 10, 64)
		if !ok || err != nil || validDate("cursor", date) != nil {
			return VariantHistoryPage{}, invalid("cursor", "is not a cursor from this list")
		}
		where, args = append(where, "(w.date < ? OR (w.date = ? AND w.id < ?))"), append(args, date, date, n)
	}
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	rows, err := db.QueryContext(ctx, `SELECT w.id, w.date, w.routine_name FROM workouts w WHERE `+strings.Join(where, " AND ")+`
		ORDER BY w.date DESC, w.id DESC LIMIT ?`, append(args, limit+1)...)
	if err != nil {
		return VariantHistoryPage{}, err
	}
	page := VariantHistoryPage{Items: []VariantWorkout{}}
	for rows.Next() {
		var it VariantWorkout
		var name sql.NullString
		if err := rows.Scan(&it.WorkoutID, &it.Date, &name); err != nil {
			rows.Close()
			return page, err
		}
		it.RoutineName = nullStr(name)
		page.Items = append(page.Items, it)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return page, err
	}
	if len(page.Items) > limit {
		page.Items = page.Items[:limit]
		last := page.Items[limit-1]
		c := last.Date + "_" + strconv.FormatInt(last.WorkoutID, 10)
		page.NextCursor = &c
	}
	for i := range page.Items {
		sets, err := loadSets(ctx, db, userID, `we.workout_id = ? AND s.variant_id = ?`, page.Items[i].WorkoutID, variantID)
		if err != nil {
			return page, err
		}
		page.Items[i].Sets = sets
	}
	return page, nil
}

// E1RMPoint is the best estimated 1RM of one workout.
type E1RMPoint struct {
	WorkoutID int64
	Date      string
	E1RM      int64
}

// ExerciseWeek is one week's totals for one exercise.
type ExerciseWeek struct {
	Start              string
	Sets, Reps, Volume int64
}

// ExerciseOverview is the exercise page's overview across every variation.
// It has no estimated 1RM, which never combines variations.
type ExerciseOverview struct {
	ThisWeek ExerciseWeek
	Weekly   []ExerciseWeek
	LastDone *string
}

// VariationStats is one variation's history on the exercise page: its own
// estimated 1RM series and PRs.
type VariationStats struct {
	VariationID int64
	LastDone    *string
	E1RMSeries  []E1RMPoint
	BestE1RM    *int64
	PRs         []PR
}

// TrendPoint is one workout on a variant card's sparkline.
type TrendPoint struct {
	Date  string
	Value int64
}

// VariantStats is a variant's best and short trend.
type VariantStats struct {
	VariantID                         int64
	BestWeight, BestSeconds, BestE1RM *int64
	Trend                             []TrendPoint
}

// exerciseOverview returns the overview, the per-variation stats (by variation
// id) and the per-variant stats of an exercise in a fixed number of grouped
// queries, however many variants it has. ctx cancels the work, db is the
// database and userID is the signed-in user. exerciseID names the exercise and
// today (YYYY-MM-DD) picks this week.
func exerciseOverview(ctx context.Context, db *sql.DB, userID, exerciseID int64, today string) (ExerciseOverview, map[int64]*VariationStats, []VariantStats, error) {
	ov := ExerciseOverview{Weekly: []ExerciseWeek{}}
	byVar := map[int64]*VariationStats{}
	varOf := func(id int64) *VariationStats {
		if byVar[id] == nil {
			byVar[id] = &VariationStats{VariationID: id, E1RMSeries: []E1RMPoint{}, PRs: []PR{}}
		}
		return byVar[id]
	}
	rows, err := db.QueryContext(ctx, `SELECT ws, sets, reps, volume FROM (
	    SELECT `+weekStartSQL("date")+` AS ws, COUNT(DISTINCT set_id) AS sets, SUM(rep_n) AS reps, SUM(volume) AS volume
	      FROM (`+segFactsSQL+`) WHERE exercise_id = ? GROUP BY ws ORDER BY ws DESC LIMIT 52)
	  ORDER BY ws`, userID, exerciseID)
	if err != nil {
		return ov, nil, nil, err
	}
	for rows.Next() {
		var w ExerciseWeek
		if err := rows.Scan(&w.Start, &w.Sets, &w.Reps, &w.Volume); err != nil {
			rows.Close()
			return ov, nil, nil, err
		}
		ov.Weekly = append(ov.Weekly, w)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return ov, nil, nil, err
	}
	if err := db.QueryRowContext(ctx, `SELECT `+weekStartSQL("?"), today, today).Scan(&ov.ThisWeek.Start); err != nil {
		return ov, nil, nil, err
	}
	for _, w := range ov.Weekly {
		if w.Start == ov.ThisWeek.Start {
			ov.ThisWeek = w
		}
	}
	// Last done, per variation (the exercise's is the latest of them).
	rows, err = db.QueryContext(ctx, `SELECT variation_id, MAX(date) FROM (`+segFactsSQL+`) WHERE exercise_id = ? GROUP BY variation_id`, userID, exerciseID)
	if err != nil {
		return ov, nil, nil, err
	}
	for rows.Next() {
		var id int64
		var last string
		if err := rows.Scan(&id, &last); err != nil {
			rows.Close()
			return ov, nil, nil, err
		}
		varOf(id).LastDone = &last
		if ov.LastDone == nil || last > *ov.LastDone {
			ov.LastDone = &last
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return ov, nil, nil, err
	}
	// Est. 1RM per variation per workout: the best across that variation's variants only.
	rows, err = db.QueryContext(ctx, `SELECT variation_id, workout_id, MIN(date), MAX(e1rm) FROM (`+variantWorkoutSQL+`)
	  WHERE exercise_id = ? GROUP BY variation_id, workout_id HAVING MAX(e1rm) IS NOT NULL
	  ORDER BY variation_id, MIN(date), MIN(started_at), workout_id`, userID, exerciseID)
	if err != nil {
		return ov, nil, nil, err
	}
	for rows.Next() {
		var id int64
		var p E1RMPoint
		if err := rows.Scan(&id, &p.WorkoutID, &p.Date, &p.E1RM); err != nil {
			rows.Close()
			return ov, nil, nil, err
		}
		v := varOf(id)
		v.E1RMSeries = append(v.E1RMSeries, p)
		if v.BestE1RM == nil || p.E1RM > *v.BestE1RM {
			v.BestE1RM = &p.E1RM
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return ov, nil, nil, err
	}
	prs, err := variationPRs(ctx, db, userID, exerciseID)
	if err != nil {
		return ov, nil, nil, err
	}
	for id, ps := range prs {
		varOf(id).PRs = ps
	}

	stats := []VariantStats{}
	idx := map[int64]int{}
	rows, err = db.QueryContext(ctx, `SELECT variant_id,
	        CASE WHEN MIN(load) = 'assisted' THEN MIN(working_weight) ELSE MAX(working_weight) END, MAX(seconds), MAX(e1rm)
	   FROM (`+variantWorkoutSQL+`) WHERE exercise_id = ? GROUP BY variant_id ORDER BY variant_id`, userID, exerciseID)
	if err != nil {
		return ov, nil, nil, err
	}
	for rows.Next() {
		var s VariantStats
		var bw, bs, be sql.NullInt64
		if err := rows.Scan(&s.VariantID, &bw, &bs, &be); err != nil {
			rows.Close()
			return ov, nil, nil, err
		}
		s.BestWeight, s.BestSeconds, s.BestE1RM, s.Trend = nullInt(bw), nullInt(bs), nullInt(be), []TrendPoint{}
		idx[s.VariantID] = len(stats)
		stats = append(stats, s)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return ov, nil, nil, err
	}
	rows, err = db.QueryContext(ctx, `SELECT variant_id, date, value FROM (
	    SELECT variant_id, date, started_at, workout_id, COALESCE(working_weight, seconds, 0) AS value,
	           ROW_NUMBER() OVER (PARTITION BY variant_id ORDER BY date DESC, started_at DESC, workout_id DESC) AS rn
	      FROM (`+variantWorkoutSQL+`) WHERE exercise_id = ?)
	  WHERE rn <= 12 ORDER BY variant_id, date, started_at, workout_id`, userID, exerciseID)
	if err != nil {
		return ov, nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var vid int64
		var p TrendPoint
		if err := rows.Scan(&vid, &p.Date, &p.Value); err != nil {
			return ov, nil, nil, err
		}
		if i, ok := idx[vid]; ok {
			stats[i].Trend = append(stats[i].Trend, p)
		}
	}
	return ov, byVar, stats, rows.Err()
}
