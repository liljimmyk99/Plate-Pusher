package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"strconv"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
)

const tsLayout = "2006-01-02T15:04:05.000Z"

// formatTS returns t in UTC in the format timestamps are stored in.
func formatTS(t time.Time) string { return t.UTC().Format(tsLayout) }

// hashToken returns the SHA-256 of a session token, the only form of it that
// is stored.
func hashToken(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

// Sessions reads and writes the sessions table. Only the SHA-256 of a token
// is stored, so a copy of the database cannot be used to sign in.
type Sessions struct {
	DB  *sql.DB
	Now func() time.Time // defaults to time.Now
}

// now returns the current time, from s.Now when a test sets it.
func (s Sessions) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

// Create starts a session for the user and returns its token (256 random bits,
// shown once) and its expiry. deviceLabel is the short label from
// auth.DeviceLabel, never a raw user agent. ctx cancels the work and userID is
// the user signing in.
func (s Sessions) Create(ctx context.Context, userID int64, deviceLabel string) (token string, expires time.Time, err error) {
	return createSession(ctx, s.DB, userID, deviceLabel, s.now())
}

type execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

// createSession stores a session for userID that starts at now, and returns
// its token and expiry. ctx cancels the work, db is the database or a
// transaction, and deviceLabel names the device (auth.UnknownDevice when
// empty).
func createSession(ctx context.Context, db execer, userID int64, deviceLabel string, now time.Time) (string, time.Time, error) {
	if deviceLabel == "" {
		deviceLabel = auth.UnknownDevice
	}
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", time.Time{}, err
	}
	token := base64.RawURLEncoding.EncodeToString(raw)
	ts := formatTS(now)
	if _, err := db.ExecContext(ctx,
		`INSERT INTO sessions (user_id, token_hash, device_label, created_at, last_used_at) VALUES (?, ?, ?, ?, ?)`,
		userID, hashToken(token), deviceLabel, ts, ts); err != nil {
		return "", time.Time{}, err
	}
	return token, now.Add(auth.MaxSessionAge), nil
}

// Lookup implements auth.SessionLookup: it finds the session and its user,
// refuses a session older than auth.MaxSessionAge, and records the use. ctx
// cancels the work and token is the bearer token. It returns the user's
// identity, auth.ErrUnknownSession or auth.ErrSessionExpired.
func (s Sessions) Lookup(ctx context.Context, token string) (auth.Identity, error) {
	var (
		sid, uid  int64
		created   string
		username  string
		name      sql.NullString
		role      string
		must, onb int
	)
	err := s.DB.QueryRowContext(ctx,
		`SELECT s.id, s.created_at, u.id, u.username, u.display_name, u.role, u.must_change_password, u.onboarded
		   FROM sessions s JOIN users u ON u.id = s.user_id
		  WHERE s.token_hash = ?`, hashToken(token)).
		Scan(&sid, &created, &uid, &username, &name, &role, &must, &onb)
	if errors.Is(err, sql.ErrNoRows) {
		return auth.Identity{}, auth.ErrUnknownSession
	}
	if err != nil {
		return auth.Identity{}, err
	}
	now := s.now()
	if t, perr := time.Parse(tsLayout, created); perr != nil || now.Sub(t) > auth.MaxSessionAge {
		return auth.Identity{}, auth.ErrSessionExpired
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE sessions SET last_used_at = ? WHERE id = ?`, formatTS(now), sid); err != nil {
		return auth.Identity{}, err
	}
	id := auth.Identity{
		ID: strconv.FormatInt(uid, 10), Username: username, Role: auth.Role(role),
		MustChangePassword: must == 1, Onboarded: onb == 1, SessionID: sid,
	}
	if name.Valid {
		id.DisplayName = &name.String
	}
	return id, nil
}

// Revoke signs out the session sessionID (this device). ctx cancels the work.
// It returns the write's error; an unknown session isn't one.
func (s Sessions) Revoke(ctx context.Context, sessionID int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE id = ?`, sessionID)
	return err
}

// RevokeAllForUser signs the user userID out everywhere. ctx cancels the work.
// It returns the write's error.
func (s Sessions) RevokeAllForUser(ctx context.Context, userID int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE user_id = ?`, userID)
	return err
}

// DeleteExpired removes sessions past their lifetime and returns how many. ctx
// cancels the work.
func (s Sessions) DeleteExpired(ctx context.Context) (int64, error) {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE created_at < ?`, formatTS(s.now().Add(-auth.MaxSessionAge)))
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// SessionInfo is one signed-in device, for Settings.
type SessionInfo struct {
	ID          int64
	DeviceLabel string
	CreatedAt   string
	LastUsedAt  string
}

// ListForUser returns the live sessions of the user userID, most recently used
// first. ctx cancels the query.
func (s Sessions) ListForUser(ctx context.Context, userID int64) ([]SessionInfo, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT id, device_label, created_at, last_used_at FROM sessions
		  WHERE user_id = ? AND created_at >= ? ORDER BY last_used_at DESC, id DESC`,
		userID, formatTS(s.now().Add(-auth.MaxSessionAge)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SessionInfo{}
	for rows.Next() {
		var si SessionInfo
		if err := rows.Scan(&si.ID, &si.DeviceLabel, &si.CreatedAt, &si.LastUsedAt); err != nil {
			return nil, err
		}
		out = append(out, si)
	}
	return out, rows.Err()
}

// RevokeForUser signs out the session sessionID if it belongs to userID;
// otherwise it returns ErrNotFound. ctx cancels the work.
func (s Sessions) RevokeForUser(ctx context.Context, userID, sessionID int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE id = ? AND user_id = ?`, sessionID, userID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// RevokeOthers signs the user userID out on every session but keep. ctx
// cancels the work. It returns the write's error.
func (s Sessions) RevokeOthers(ctx context.Context, userID, keep int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE user_id = ? AND id <> ?`, userID, keep)
	return err
}
