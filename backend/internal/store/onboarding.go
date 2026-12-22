package store

import (
	"context"
	"database/sql"
)

// SplitGroups are the empty routine groups each split creates at first
// sign-in (root AGENTS.md §6, use case 14). The split itself is not stored.
var SplitGroups = map[string][]string{
	"body_part":      {"Legs", "Chest", "Back", "Shoulders", "Arms"},
	"push_pull_legs": {"Push", "Pull", "Legs"},
	"upper_lower":    {"Upper", "Lower"},
	"full_body":      {"Full Body A", "Full Body B"},
	"custom":         {},
}

// Onboard creates the split's routine groups and sets onboarded and the weekly
// goal in one transaction. A second call is 409 already_onboarded. ctx cancels
// the work, db is the database and userID is the signed-in user. split is a
// key of SplitGroups and weeklyGoal is 1 to 7; anything else is a validation
// error. It returns ErrNoUser for an unknown user.
func Onboard(ctx context.Context, db *sql.DB, userID int64, split string, weeklyGoal int) error {
	names, ok := SplitGroups[split]
	if !ok {
		return invalid("split", "is not a known split")
	}
	if weeklyGoal < 1 || weeklyGoal > 7 {
		return invalid("weekly_goal", "must be between 1 and 7")
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx,
		`UPDATE users SET onboarded = 1, weekly_goal = ?, updated_at = ? WHERE id = ? AND onboarded = 0`, weeklyGoal, nowTS(), userID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		if ok, err := exists(ctx, tx, `SELECT 1 FROM users WHERE id = ?`, userID); err != nil {
			return err
		} else if !ok {
			return ErrNoUser
		}
		return conflict("already_onboarded", "You've already chosen a split. Change your routine groups on the Routines screen.")
	}
	for _, name := range names {
		if _, err := createRoutineGroupTx(ctx, tx, userID, name); err != nil && err != errRoutineGroupExists {
			return err
		}
	}
	return tx.Commit()
}
