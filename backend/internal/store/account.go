package store

import (
	"context"
	"database/sql"
	"strings"
	"unicode/utf8"
)

// SetDisplayName stores the user's display name, trimmed; empty clears it. ctx
// cancels the work, db is the database and userID is the signed-in user. It
// returns the stored name (nil when cleared), or a validation error over 100
// characters.
func SetDisplayName(ctx context.Context, db *sql.DB, userID int64, name string) (*string, error) {
	name = strings.TrimSpace(name)
	if utf8.RuneCountInString(name) > 100 {
		return nil, invalid("display_name", "must be 100 characters or fewer")
	}
	res, err := db.ExecContext(ctx, `UPDATE users SET display_name = NULLIF(?, ''), updated_at = ? WHERE id = ?`, name, nowTS(), userID)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, ErrNoUser
	}
	if name == "" {
		return nil, nil
	}
	return &name, nil
}

// DeletedCounts is how many rows DeleteAllData removed. Counts only.
type DeletedCounts struct {
	Workouts, Routines, Exercises int64
}

// DeleteAllData removes, in one transaction, the user's workouts, routines,
// supersets, exercises and imports, and everything that cascades from them.
// The login, sessions, settings, muscle groups and routine groups stay. ctx
// cancels the work, db is the database and userID is the account whose data
// goes.
func DeleteAllData(ctx context.Context, db *sql.DB, userID int64) (DeletedCounts, error) {
	var c DeletedCounts
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return c, err
	}
	defer tx.Rollback()
	// Workouts first: the triggers refuse to delete anything with history.
	for _, d := range []struct {
		query string
		n     *int64
	}{
		{`DELETE FROM workouts WHERE user_id = ?`, &c.Workouts},
		{`DELETE FROM routines WHERE user_id = ?`, &c.Routines},
		{`DELETE FROM supersets WHERE user_id = ?`, nil},
		{`DELETE FROM exercises WHERE user_id = ?`, &c.Exercises},
		{`DELETE FROM imports WHERE user_id = ?`, nil},
	} {
		res, err := tx.ExecContext(ctx, d.query, userID)
		if err != nil {
			return DeletedCounts{}, err
		}
		if d.n != nil {
			if *d.n, err = res.RowsAffected(); err != nil {
				return DeletedCounts{}, err
			}
		}
	}
	return c, tx.Commit()
}
