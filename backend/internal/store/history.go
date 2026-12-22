package store

import (
	"context"
	"database/sql"
	"strconv"
	"strings"
)

// History (use case 10): finished workouts by week, with filters and paging.

// HistoryFilter narrows ListWorkouts. RoutineID "none" means empty workouts.
type HistoryFilter struct {
	From, To  *string
	RoutineID *string
	Cursor    *string
	Limit     int
}

// WorkoutRow is one finished workout in the history list.
type WorkoutRow struct {
	ID          int64
	RoutineID   *int64
	RoutineName *string
	Date        string
	StartedAt   string
	FinishedAt  string
	EntryCount  int64
	SetCount    int64
	WeekStart   string
	PRCount     int64
}

// WeekProgress is a Monday-to-Sunday week: workouts finished against the goal.
type WeekProgress struct {
	Start, End string
	Workouts   int64
	Goal       int64
}

// HistoryPage is one page of the history list.
type HistoryPage struct {
	Items      []WorkoutRow
	Weeks      []WeekProgress
	NextCursor *string
}

// weekStartSQL returns the SQL for the Monday on or before d, itself a SQL
// expression for a YYYY-MM-DD date.
func weekStartSQL(d string) string {
	return `date(` + d + `, '-' || ((CAST(strftime('%w', ` + d + `) AS INTEGER) + 6) % 7) || ' days')`
}

// ListWorkouts returns one page of the user's finished workouts, newest first,
// and the weeks they fall in. ctx cancels the work, db is the database and
// userID is the signed-in user. f holds the date range, routine, cursor and
// page size (20 by default, at most 100). A bad filter is a validation error.
func ListWorkouts(ctx context.Context, db *sql.DB, userID int64, f HistoryFilter) (HistoryPage, error) {
	where := []string{"w.user_id = ?", "w.finished_at IS NOT NULL"}
	args := []any{userID}
	if f.From != nil {
		if err := validDate("from", *f.From); err != nil {
			return HistoryPage{}, err
		}
		where, args = append(where, "w.date >= ?"), append(args, *f.From)
	}
	if f.To != nil {
		if err := validDate("to", *f.To); err != nil {
			return HistoryPage{}, err
		}
		where, args = append(where, "w.date <= ?"), append(args, *f.To)
	}
	if f.RoutineID != nil {
		if *f.RoutineID == "none" {
			where = append(where, "w.routine_name IS NULL")
		} else {
			rid, err := strconv.ParseInt(*f.RoutineID, 10, 64)
			if err != nil || rid <= 0 {
				return HistoryPage{}, invalid("routine_id", "must be a routine id or none")
			}
			where, args = append(where, "w.routine_id = ?"), append(args, rid)
		}
	}
	if f.Cursor != nil {
		date, id, ok := strings.Cut(*f.Cursor, "_")
		n, err := strconv.ParseInt(id, 10, 64)
		if !ok || err != nil || validDate("cursor", date) != nil {
			return HistoryPage{}, invalid("cursor", "is not a cursor from this list")
		}
		where, args = append(where, "(w.date < ? OR (w.date = ? AND w.id < ?))"), append(args, date, date, n)
	}
	limit := f.Limit
	if limit <= 0 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	rows, err := db.QueryContext(ctx,
		`SELECT w.id, w.routine_id, w.routine_name, w.date, w.started_at, w.finished_at,
		        (SELECT count(*) FROM workout_entries e WHERE e.workout_id = w.id AND e.status = 'done'),
		        (SELECT count(*) FROM logged_sets s JOIN workout_entries e ON e.id = s.entry_id WHERE e.workout_id = w.id),
		        `+weekStartSQL("w.date")+`
		   FROM workouts w WHERE `+strings.Join(where, " AND ")+`
		  ORDER BY w.date DESC, w.id DESC LIMIT ?`, append(args, limit+1)...)
	if err != nil {
		return HistoryPage{}, err
	}
	page := HistoryPage{Items: []WorkoutRow{}, Weeks: []WeekProgress{}}
	for rows.Next() {
		var r WorkoutRow
		var rid sql.NullInt64
		var rname sql.NullString
		if err := rows.Scan(&r.ID, &rid, &rname, &r.Date, &r.StartedAt, &r.FinishedAt, &r.EntryCount, &r.SetCount, &r.WeekStart); err != nil {
			rows.Close()
			return HistoryPage{}, err
		}
		r.RoutineID, r.RoutineName = nullInt(rid), nullStr(rname)
		page.Items = append(page.Items, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return HistoryPage{}, err
	}
	if len(page.Items) > limit {
		page.Items = page.Items[:limit]
		last := page.Items[limit-1]
		c := last.Date + "_" + strconv.FormatInt(last.ID, 10)
		page.NextCursor = &c
	}
	if len(page.Items) == 0 {
		return page, nil
	}
	ids := make([]int64, len(page.Items))
	for i, it := range page.Items {
		ids[i] = it.ID
	}
	counts, err := prCounts(ctx, db, userID, ids)
	if err != nil {
		return HistoryPage{}, err
	}
	for i := range page.Items {
		page.Items[i].PRCount = counts[page.Items[i].ID]
	}
	goal, err := WeeklyGoal(ctx, db, userID)
	if err != nil {
		return HistoryPage{}, err
	}
	// Every week of this page, with all its finished workouts (unfiltered).
	newest, oldest := page.Items[0].WeekStart, page.Items[len(page.Items)-1].WeekStart
	wrows, err := db.QueryContext(ctx,
		`SELECT ws, date(ws, '+6 days'), count(*) FROM (
		    SELECT `+weekStartSQL("date")+` AS ws FROM workouts WHERE user_id = ? AND finished_at IS NOT NULL)
		  WHERE ws BETWEEN ? AND ? GROUP BY ws ORDER BY ws DESC`, userID, oldest, newest)
	if err != nil {
		return HistoryPage{}, err
	}
	defer wrows.Close()
	listed := map[string]bool{}
	for _, it := range page.Items {
		listed[it.WeekStart] = true
	}
	for wrows.Next() {
		w := WeekProgress{Goal: int64(goal)}
		if err := wrows.Scan(&w.Start, &w.End, &w.Workouts); err != nil {
			return HistoryPage{}, err
		}
		if listed[w.Start] {
			page.Weeks = append(page.Weeks, w)
		}
	}
	return page, wrows.Err()
}

// UpdateWorkout changes a workout's date or notes. It never touches a target
// load, a routine or a logged set. ctx cancels the work, db is the database,
// userID is the signed-in user and id is the workout. date is nil to keep it;
// notes are only written when notesSet, and nil then clears them. It returns
// the updated workout, or ErrNotFound when it isn't one of the user's.
func UpdateWorkout(ctx context.Context, db *sql.DB, userID, id int64, date *string, notesSet bool, notes *string) (Workout, error) {
	var sets []string
	var args []any
	if date != nil {
		if err := validDate("date", *date); err != nil {
			return Workout{}, err
		}
		sets, args = append(sets, "date = ?"), append(args, *date)
	}
	if notesSet {
		n := optText(notes)
		if n != nil && len([]rune(*n)) > 4000 {
			return Workout{}, invalid("notes", "is at most 4000 characters")
		}
		sets, args = append(sets, "notes = ?"), append(args, n)
	}
	if len(sets) > 0 {
		res, err := db.ExecContext(ctx, `UPDATE workouts SET `+strings.Join(sets, ", ")+` WHERE id = ? AND user_id = ?`, append(args, id, userID)...)
		if err != nil {
			return Workout{}, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return Workout{}, ErrNotFound
		}
	}
	return GetWorkout(ctx, db, userID, id)
}
