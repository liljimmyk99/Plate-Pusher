package store

import (
	"context"
	"database/sql"
	"time"
)

// Analytics (use case 11): numbers derived from finished workouts. Every
// aggregation is SQL over segFactsSQL; nothing here writes.

// segFactsSQL is one row per logged segment of the user's finished workouts,
// with what it adds to reps and volume (backend/AGENTS.md, Volume):
//   - reps: the segment's reps (duration segments add none);
//   - volume: weight × reps, where bodyweight weight is the added weight and
//     assisted and duration segments add nothing.
//
// group_id is the one muscle group that counts for the set: the variation's
// first extra group when it has one, else the exercise's first group.
// shortcut: M7 shim, replaced by #226 (full credit to every effective group).
//
// It takes one argument, the user id, and is used as a subquery.
const segFactsSQL = `SELECT w.id AS workout_id, w.date AS date, w.started_at AS started_at,
        l.id AS set_id, l.variant_id AS variant_id, v.exercise_id AS exercise_id,
        COALESCE((SELECT vm.muscle_group_id FROM variation_muscle_groups vm WHERE vm.variation_id = v.variation_id ORDER BY vm.rowid LIMIT 1),
                 (SELECT em.muscle_group_id FROM exercise_muscle_groups em WHERE em.exercise_id = v.exercise_id ORDER BY em.rowid LIMIT 1)) AS group_id,
        x.load AS load, x.tracking AS tracking, g.position AS position,
        g.weight AS weight, g.reps AS reps, g.seconds AS seconds, g.to_failure AS to_failure,
        COALESCE(g.reps, 0) AS rep_n,
        CASE WHEN x.load = 'assisted' OR g.reps IS NULL THEN 0 ELSE g.weight * g.reps END AS volume
   FROM workouts w
   JOIN workout_entries e ON e.workout_id = w.id
   JOIN logged_sets l ON l.entry_id = e.id
   JOIN set_segments g ON g.logged_set_id = l.id
   JOIN variants v ON v.id = l.variant_id
   JOIN variations x ON x.id = v.variation_id
  WHERE w.user_id = ? AND w.finished_at IS NOT NULL`

// maxRangeWeeks caps an analytics date range.
const maxRangeWeeks = 366

// WeekTotals is one Monday-to-Sunday week's totals.
type WeekTotals struct {
	Start, End                   string
	Workouts, Sets, Reps, Volume int64
	MuscleGroups                 []MuscleGroupWeek
}

// MuscleGroupWeek is one muscle group's totals in a week, counting each
// exercise toward its primary group only.
type MuscleGroupWeek struct {
	ID                 int64
	Name               string
	Deprecated         bool
	Sets, Reps, Volume int64
}

// WorkoutVolume is one finished workout's totals.
type WorkoutVolume struct {
	ID                 int64
	Date               string
	RoutineName        *string
	Sets, Reps, Volume int64
}

// WeeklyAnalytics is reps and volume per week and per workout.
type WeeklyAnalytics struct {
	Weeks    []WeekTotals
	Workouts []WorkoutVolume
}

// checkRange validates an inclusive from..to date range.
func checkRange(from, to string) error {
	if err := validDate("from", from); err != nil {
		return err
	}
	if err := validDate("to", to); err != nil {
		return err
	}
	f, _ := time.Parse("2006-01-02", from)
	t, _ := time.Parse("2006-01-02", to)
	if t.Before(f) {
		return invalid("to", "must be on or after from")
	}
	if t.Sub(f) > maxRangeWeeks*7*24*time.Hour {
		return invalid("to", "the range is at most 366 weeks")
	}
	return nil
}

// weeksCTE lists the Monday of every week overlapping a range. Arguments:
// from, from, to.
func weeksCTE() string {
	return `wk(ws) AS (SELECT ` + weekStartSQL("?") + ` UNION ALL
	          SELECT date(ws, '+7 days') FROM wk WHERE date(ws, '+7 days') <= ?)`
}

// perWorkoutCTE is each finished workout dated in ?..? with its totals.
// Arguments: user id (workouts), user id (segFactsSQL), from, to.
const perWorkoutCTE = `pw AS (
	SELECT w.id, w.date, w.routine_name, w.started_at,
	       COUNT(DISTINCT f.set_id) AS sets, COALESCE(SUM(f.rep_n), 0) AS reps, COALESCE(SUM(f.volume), 0) AS volume
	  FROM workouts w LEFT JOIN (` + segFactsSQL + `) f ON f.workout_id = w.id
	 WHERE w.user_id = ? AND w.finished_at IS NOT NULL AND w.date BETWEEN ? AND ?
	 GROUP BY w.id)`

// Weekly returns reps and volume per week (every week overlapping the
// range, oldest first) and per workout, for finished workouts dated from..to.
func Weekly(ctx context.Context, db *sql.DB, userID int64, from, to string) (WeeklyAnalytics, error) {
	if err := checkRange(from, to); err != nil {
		return WeeklyAnalytics{}, err
	}
	out := WeeklyAnalytics{Weeks: []WeekTotals{}, Workouts: []WorkoutVolume{}}
	rows, err := db.QueryContext(ctx, `WITH `+perWorkoutCTE+`
		SELECT id, date, routine_name, sets, reps, volume FROM pw ORDER BY date, started_at, id`,
		userID, userID, from, to)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var w WorkoutVolume
		var name sql.NullString
		if err := rows.Scan(&w.ID, &w.Date, &name, &w.Sets, &w.Reps, &w.Volume); err != nil {
			rows.Close()
			return out, err
		}
		w.RoutineName = nullStr(name)
		out.Workouts = append(out.Workouts, w)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	rows, err = db.QueryContext(ctx, `WITH RECURSIVE `+weeksCTE()+`, `+perWorkoutCTE+`
		SELECT wk.ws, date(wk.ws, '+6 days'), COUNT(pw.id), COALESCE(SUM(pw.sets), 0),
		       COALESCE(SUM(pw.reps), 0), COALESCE(SUM(pw.volume), 0)
		  FROM wk LEFT JOIN pw ON `+weekStartSQL("pw.date")+` = wk.ws
		 GROUP BY wk.ws ORDER BY wk.ws`,
		from, from, to, userID, userID, from, to)
	if err != nil {
		return out, err
	}
	idx := map[string]int{}
	for rows.Next() {
		w := WeekTotals{MuscleGroups: []MuscleGroupWeek{}}
		if err := rows.Scan(&w.Start, &w.End, &w.Workouts, &w.Sets, &w.Reps, &w.Volume); err != nil {
			rows.Close()
			return out, err
		}
		idx[w.Start] = len(out.Weeks)
		out.Weeks = append(out.Weeks, w)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	// Per muscle group: the primary group only (the variation's own, else the exercise's).
	rows, err = db.QueryContext(ctx, `SELECT `+weekStartSQL("f.date")+` AS ws, mg.id, mg.name, mg.deprecated,
	        COUNT(DISTINCT f.set_id), SUM(f.rep_n), SUM(f.volume)
	   FROM (`+segFactsSQL+`) f
	   JOIN muscle_groups mg ON mg.id = f.group_id
	  WHERE f.date BETWEEN ? AND ?
	  GROUP BY ws, mg.id ORDER BY ws, mg.sort_order, mg.id`, userID, from, to)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var ws string
		var m MuscleGroupWeek
		if err := rows.Scan(&ws, &m.ID, &m.Name, &m.Deprecated, &m.Sets, &m.Reps, &m.Volume); err != nil {
			return out, err
		}
		if i, ok := idx[ws]; ok {
			out.Weeks[i].MuscleGroups = append(out.Weeks[i].MuscleGroups, m)
		}
	}
	return out, rows.Err()
}

// segmentVolume is what one segment adds to volume (segFactsSQL in Go, for
// a workout already loaded in memory).
func segmentVolume(load string, g Segment) int64 {
	if load == LoadAssisted || g.Reps == nil {
		return 0
	}
	return g.Weight * *g.Reps
}
