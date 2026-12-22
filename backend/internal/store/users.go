package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Role values match the users.role CHECK constraint.
const (
	RoleAdmin  = "admin"
	RoleMember = "member"
)

// ErrUserExists is returned when the username is taken (case-insensitively).
var ErrUserExists = errors.New("user with this username already exists")

// ErrNoUser is returned when no user matches.
var ErrNoUser = errors.New("no such user")

// NewUser describes an account to add. PasswordHash is an encoded argon2id
// hash (auth.Hasher.Hash); this package never sees a plain password.
type NewUser struct {
	Username           string
	PasswordHash       string
	MustChangePassword bool
	DisplayName        string // optional
	Role               string // RoleAdmin or RoleMember
}

// AddUser inserts a user and returns the new id. The six seed muscle groups
// (root AGENTS.md §4) are created in the same transaction. ctx cancels the
// work, db is the database and u is the account. It returns ErrUserExists when
// the username is taken, or an error when a field is missing or the role is
// unknown.
func AddUser(ctx context.Context, db *sql.DB, u NewUser) (int64, error) {
	u.Username = strings.TrimSpace(u.Username)
	if u.Username == "" {
		return 0, errors.New("username is required")
	}
	if u.PasswordHash == "" {
		return 0, errors.New("password hash is required")
	}
	if u.Role != RoleAdmin && u.Role != RoleMember {
		return 0, fmt.Errorf("invalid role %q (want admin or member)", u.Role)
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	var exists bool
	if err := tx.QueryRowContext(ctx,
		`SELECT EXISTS (SELECT 1 FROM users WHERE username = ?)`, u.Username).Scan(&exists); err != nil {
		return 0, err
	}
	if exists {
		return 0, ErrUserExists
	}

	res, err := tx.ExecContext(ctx,
		`INSERT INTO users (username, password_hash, must_change_password, display_name, role) VALUES (?, ?, ?, NULLIF(?, ''), ?)`,
		u.Username, u.PasswordHash, u.MustChangePassword, strings.TrimSpace(u.DisplayName), u.Role)
	if err != nil {
		return 0, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	if err := seedMuscleGroups(ctx, tx, id); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return id, nil
}

// UserAuth is what sign-in needs about an account.
type UserAuth struct {
	ID                 int64
	Username           string
	PasswordHash       string
	MustChangePassword bool
	Onboarded          bool
	DisplayName        *string
	Role               string
}

const userAuthCols = `id, username, password_hash, must_change_password, onboarded, display_name, role`

// FindUserByUsername returns the account for a username (case-insensitive), or
// ErrNoUser. ctx cancels the query and db is the database.
func FindUserByUsername(ctx context.Context, db *sql.DB, username string) (UserAuth, error) {
	return scanUserAuth(db.QueryRowContext(ctx,
		`SELECT `+userAuthCols+` FROM users WHERE username = ?`, strings.TrimSpace(username)))
}

// FindUserByID returns the account for an id, or ErrNoUser. ctx cancels the
// query and db is the database.
func FindUserByID(ctx context.Context, db *sql.DB, id int64) (UserAuth, error) {
	return scanUserAuth(db.QueryRowContext(ctx, `SELECT `+userAuthCols+` FROM users WHERE id = ?`, id))
}

// scanUserAuth returns the account read from row, which selects userAuthCols,
// or ErrNoUser when there is none.
func scanUserAuth(row *sql.Row) (UserAuth, error) {
	var u UserAuth
	var name sql.NullString
	err := row.Scan(&u.ID, &u.Username, &u.PasswordHash, &u.MustChangePassword, &u.Onboarded, &name, &u.Role)
	if errors.Is(err, sql.ErrNoRows) {
		return UserAuth{}, ErrNoUser
	}
	if err != nil {
		return UserAuth{}, err
	}
	if name.Valid {
		u.DisplayName = &name.String
	}
	return u, nil
}

// SetPassword stores hash as the password of userID and signs them out on
// every device (all their sessions are deleted), in one transaction.
// mustChange makes them choose their own at next sign-in. ctx cancels the work
// and db is the database. It returns ErrNoUser when the id matches nobody.
func SetPassword(ctx context.Context, db *sql.DB, userID int64, hash string, mustChange bool) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx,
		`UPDATE users SET password_hash = ?, must_change_password = ?, updated_at = ? WHERE id = ?`,
		hash, mustChange, formatTS(time.Now()), userID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNoUser
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE user_id = ?`, userID); err != nil {
		return err
	}
	return tx.Commit()
}

// AdminUserRow is an account as the admin panel lists it. Never carries a
// password or hash.
type AdminUserRow struct {
	ID                 int64
	Username           string
	DisplayName        *string
	Role               string
	MustChangePassword bool
	CreatedAt          string
	LastActive         *string // latest last_used_at over the account's sessions
}

// ListUsers returns every account, oldest first (the admin panel). ctx cancels
// the query and db is the database.
func ListUsers(ctx context.Context, db *sql.DB) ([]AdminUserRow, error) {
	rows, err := db.QueryContext(ctx,
		`SELECT u.id, u.username, u.display_name, u.role, u.must_change_password, u.created_at,
		        (SELECT max(s.last_used_at) FROM sessions s WHERE s.user_id = u.id)
		   FROM users u ORDER BY u.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AdminUserRow{}
	for rows.Next() {
		var r AdminUserRow
		var name, last sql.NullString
		if err := rows.Scan(&r.ID, &r.Username, &name, &r.Role, &r.MustChangePassword, &r.CreatedAt, &last); err != nil {
			return nil, err
		}
		r.DisplayName, r.LastActive = nullStr(name), nullStr(last)
		out = append(out, r)
	}
	return out, rows.Err()
}

// GetUserRow returns the account with this id as the admin panel shows it, or
// ErrNoUser. ctx cancels the query and db is the database.
func GetUserRow(ctx context.Context, db *sql.DB, id int64) (AdminUserRow, error) {
	rows, err := ListUsers(ctx, db)
	if err != nil {
		return AdminUserRow{}, err
	}
	for _, r := range rows {
		if r.ID == id {
			return r, nil
		}
	}
	return AdminUserRow{}, ErrNoUser
}
