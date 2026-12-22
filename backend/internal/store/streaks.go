package store

import (
	"context"
	"database/sql"
	"strconv"
)

// Frequency and weekly streaks (use case 11, backend/AGENTS.md Streaks).
// Weeks run Monday to Sunday by workout date. A streak counts consecutive
// qualifying weeks back from its anchor: the current week if it already
// qualifies, otherwise last week, so an unfinished current week neither
// counts nor breaks a streak.

// FrequencyWeek is one week's finished workouts and days trained.
type FrequencyWeek struct {
	Start, End            string
	Workouts, DaysTrained int64
}

// MuscleGroupStreak is a muscle group's weekly streak (any set whose
// variation's effective groups include it).
type MuscleGroupStreak struct {
	ID              int64
	Name            string
	Deprecated      bool
	Streak          int64
	TrainedThisWeek bool
	LastTrained     *string
}

// Frequency is workouts per week and the weekly streaks.
type Frequency struct {
	Goal               int64
	GoalStreak         int64
	ThisWeek           FrequencyWeek
	Weeks              []FrequencyWeek
	MuscleGroupStreaks []MuscleGroupStreak
}

// streakSQL counts, per key, consecutive weeks in quals(key, ws) back from
// anchors(key, a). Week starts are Mondays, so consecutive weeks are 7 days
// apart: the i-th newest qualifying week on or before the anchor is part of
// the streak only if it is exactly i-1 weeks before the anchor.
const streakSQL = `SELECT q.k AS k, COUNT(*) AS n FROM (
	    SELECT quals.k, quals.ws, anchors.a, ROW_NUMBER() OVER (PARTITION BY quals.k ORDER BY quals.ws DESC) AS rn
	      FROM quals JOIN anchors ON anchors.k = quals.k WHERE quals.ws <= anchors.a) q
	 WHERE CAST(round((julianday(q.a) - julianday(q.ws)) / 7) AS INTEGER) = q.rn - 1
	 GROUP BY q.k`

// GetFrequency returns the last n weeks (ending with the week of today,
// YYYY-MM-DD) and the weekly-goal and muscle-group streaks. n is 1 to 104; 0
// means 12. ctx cancels the work, db is the database and userID is the
// signed-in user.
func GetFrequency(ctx context.Context, db *sql.DB, userID int64, today string, n int) (Frequency, error) {
	if err := validDate("today", today); err != nil {
		return Frequency{}, err
	}
	if n == 0 {
		n = 12
	}
	if n < 1 || n > 104 {
		return Frequency{}, invalid("weeks", "must be 1 to 104")
	}
	goal, err := WeeklyGoal(ctx, db, userID)
	if err != nil {
		return Frequency{}, err
	}
	out := Frequency{Goal: int64(goal), Weeks: []FrequencyWeek{}, MuscleGroupStreaks: []MuscleGroupStreak{}}
	var cw string
	if err := db.QueryRowContext(ctx, `SELECT `+weekStartSQL("?"), today, today).Scan(&cw); err != nil {
		return out, err
	}

	// The last n weeks.
	rows, err := db.QueryContext(ctx, `WITH RECURSIVE wk(ws) AS (
	      SELECT date(?, '-`+strconv.Itoa((n-1)*7)+` days') UNION ALL SELECT date(ws, '+7 days') FROM wk WHERE ws < ?),
	    w AS (SELECT `+weekStartSQL("date")+` AS ws, date FROM workouts WHERE user_id = ? AND finished_at IS NOT NULL)
	  SELECT wk.ws, date(wk.ws, '+6 days'), COUNT(w.ws), COUNT(DISTINCT w.date)
	    FROM wk LEFT JOIN w ON w.ws = wk.ws GROUP BY wk.ws ORDER BY wk.ws`, cw, cw, userID)
	if err != nil {
		return out, err
	}
	for rows.Next() {
		var w FrequencyWeek
		if err := rows.Scan(&w.Start, &w.End, &w.Workouts, &w.DaysTrained); err != nil {
			rows.Close()
			return out, err
		}
		out.Weeks = append(out.Weeks, w)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return out, err
	}
	out.ThisWeek = out.Weeks[len(out.Weeks)-1]

	// Weekly-goal streak: weeks up to the current one with at least goal workouts.
	err = db.QueryRowContext(ctx, `WITH
	    quals AS (SELECT 0 AS k, ws FROM (SELECT `+weekStartSQL("date")+` AS ws FROM workouts
	               WHERE user_id = ? AND finished_at IS NOT NULL) WHERE ws <= ? GROUP BY ws HAVING COUNT(*) >= ?),
	    anchors AS (SELECT 0 AS k, CASE WHEN EXISTS (SELECT 1 FROM quals WHERE ws = ?) THEN ? ELSE date(?, '-7 days') END AS a),
	    streaks AS (`+streakSQL+`)
	  SELECT COALESCE((SELECT n FROM streaks), 0)`,
		userID, cw, goal, cw, cw, cw).Scan(&out.GoalStreak)
	if err != nil {
		return out, err
	}

	// Muscle-group streaks: weeks with a set whose variation's effective groups include it.
	trained := `SELECT DISTINCT eg.muscle_group_id AS k, ` + weekStartSQL("f.date") + ` AS ws, f.date AS date
	    FROM (` + segFactsSQL + `) f JOIN variation_effective_muscle_groups eg ON eg.variation_id = f.variation_id`
	rows, err = db.QueryContext(ctx, `WITH
	    tr AS (`+trained+`),
	    quals AS (SELECT DISTINCT k, ws FROM tr WHERE ws <= ?),
	    anchors AS (SELECT mg.id AS k, CASE WHEN EXISTS (SELECT 1 FROM quals WHERE quals.k = mg.id AND ws = ?) THEN ? ELSE date(?, '-7 days') END AS a
	                  FROM muscle_groups mg WHERE mg.user_id = ?),
	    streaks AS (`+streakSQL+`)
	  SELECT mg.id, mg.name, mg.deprecated, COALESCE(s.n, 0),
	         EXISTS (SELECT 1 FROM quals WHERE quals.k = mg.id AND quals.ws = ?),
	         (SELECT MAX(date) FROM tr WHERE tr.k = mg.id AND tr.ws <= ?)
	    FROM muscle_groups mg LEFT JOIN streaks s ON s.k = mg.id
	   WHERE mg.user_id = ? AND (mg.deprecated = 0 OR COALESCE(s.n, 0) > 0)
	   ORDER BY mg.sort_order, mg.id`,
		userID, cw, cw, cw, cw, userID, cw, cw, userID)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var m MuscleGroupStreak
		var last sql.NullString
		if err := rows.Scan(&m.ID, &m.Name, &m.Deprecated, &m.Streak, &m.TrainedThisWeek, &last); err != nil {
			return out, err
		}
		m.LastTrained = nullStr(last)
		out.MuscleGroupStreaks = append(out.MuscleGroupStreaks, m)
	}
	return out, rows.Err()
}
