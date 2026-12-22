package store

import (
	"context"
	"database/sql"
	"errors"
)

// WeeklyGoal returns the user's weekly workout goal, or ErrNoUser. ctx cancels
// the work, db is the database and userID is the signed-in user.
func WeeklyGoal(ctx context.Context, db *sql.DB, userID int64) (int, error) {
	var g int
	err := db.QueryRowContext(ctx, `SELECT weekly_goal FROM users WHERE id = ?`, userID).Scan(&g)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNoUser
	}
	return g, err
}

// SetWeeklyGoal changes the weekly workout goal to goal (1-7). ctx cancels the
// work, db is the database and userID is the signed-in user. It returns a
// validation error out of that range, or ErrNoUser.
func SetWeeklyGoal(ctx context.Context, db *sql.DB, userID int64, goal int) error {
	if goal < 1 || goal > 7 {
		return invalid("weekly_goal", "must be between 1 and 7")
	}
	res, err := db.ExecContext(ctx, `UPDATE users SET weekly_goal = ?, updated_at = ? WHERE id = ?`, goal, nowTS(), userID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNoUser
	}
	return nil
}
