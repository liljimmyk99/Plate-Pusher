package store

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
)

func TestAddUserDefaultsAndDuplicates(t *testing.T) {
	db := NewTestDB(t)
	ctx := context.Background()
	id, err := AddUser(ctx, db, NewUser{Username: "Admin-One", PasswordHash: "h", DisplayName: " Ada ", Role: RoleAdmin})
	if err != nil {
		t.Fatal(err)
	}
	var role, name string
	var goal, onboarded, must int
	if err := db.QueryRow(`SELECT role, display_name, weekly_goal, onboarded, must_change_password FROM users WHERE id = ?`, id).
		Scan(&role, &name, &goal, &onboarded, &must); err != nil {
		t.Fatal(err)
	}
	if role != "admin" || name != "Ada" || goal != 3 || onboarded != 0 || must != 0 {
		t.Fatalf("got role=%q name=%q goal=%d onboarded=%d must=%d", role, name, goal, onboarded, must)
	}
	// Usernames are unique case-insensitively.
	if _, err := AddUser(ctx, db, NewUser{Username: "admin-one", PasswordHash: "h", Role: RoleMember}); !errors.Is(err, ErrUserExists) {
		t.Fatalf("duplicate err = %v", err)
	}
	u, err := FindUserByUsername(ctx, db, "ADMIN-ONE")
	if err != nil || u.ID != id {
		t.Fatalf("lookup = %+v, %v", u, err)
	}
	if _, err := FindUserByUsername(ctx, db, "nobody"); !errors.Is(err, ErrNoUser) {
		t.Fatalf("unknown err = %v", err)
	}
}

func TestAddUserValidation(t *testing.T) {
	db := NewTestDB(t)
	ctx := context.Background()
	if _, err := AddUser(ctx, db, NewUser{Username: " ", PasswordHash: "h", Role: RoleAdmin}); err == nil {
		t.Error("empty username accepted")
	}
	if _, err := AddUser(ctx, db, NewUser{Username: "x", PasswordHash: "h", Role: "owner"}); err == nil {
		t.Error("bad role accepted")
	}
	if _, err := AddUser(ctx, db, NewUser{Username: "x", Role: RoleMember}); err == nil {
		t.Error("empty hash accepted")
	}
}

func TestSetPasswordRevokesSessions(t *testing.T) {
	db := NewTestDB(t)
	ctx := context.Background()
	id, _ := AddUser(ctx, db, NewUser{Username: "u", PasswordHash: "old", Role: RoleMember})
	s := Sessions{DB: db}
	tok, _, err := s.Create(ctx, id, "Mac · Safari")
	if err != nil {
		t.Fatal(err)
	}
	if err := SetPassword(ctx, db, id, "new", true); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Lookup(ctx, tok); !errors.Is(err, auth.ErrUnknownSession) {
		t.Fatalf("lookup after reset = %v", err)
	}
	u, _ := FindUserByID(ctx, db, id)
	if u.PasswordHash != "new" || !u.MustChangePassword {
		t.Fatalf("user = %+v", u)
	}
	if err := SetPassword(ctx, db, 999, "x", false); !errors.Is(err, ErrNoUser) {
		t.Fatalf("unknown user err = %v", err)
	}
}

func TestSessionsLifecycle(t *testing.T) {
	db := NewTestDB(t)
	ctx := context.Background()
	id, _ := AddUser(ctx, db, NewUser{Username: "u", PasswordHash: "h", Role: RoleMember})
	now := time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)
	s := Sessions{DB: db, Now: func() time.Time { return now }}

	tok, exp, err := s.Create(ctx, id, "iPhone · Safari")
	if err != nil {
		t.Fatal(err)
	}
	if !exp.Equal(now.Add(auth.MaxSessionAge)) {
		t.Fatalf("expires = %v", exp)
	}
	// Only the hash is stored, with the device label.
	var stored []byte
	var label string
	db.QueryRow(`SELECT token_hash, device_label FROM sessions WHERE user_id = ?`, id).Scan(&stored, &label)
	if string(stored) == tok || len(stored) != 32 || label != "iPhone · Safari" {
		t.Fatalf("stored hash len=%d label=%q", len(stored), label)
	}
	ident, err := s.Lookup(ctx, tok)
	if err != nil || ident.ID != "1" || ident.Username != "u" || ident.SessionID == 0 {
		t.Fatalf("lookup = %+v, %v", ident, err)
	}
	// Empty labels fall back to the generic one.
	tok2, _, _ := s.Create(ctx, id, "")
	db.QueryRow(`SELECT device_label FROM sessions WHERE token_hash = ?`, hashToken(tok2)).Scan(&label)
	if label != auth.UnknownDevice {
		t.Fatalf("fallback label = %q", label)
	}

	// Still valid on the last day, expired after 30 days.
	now = now.Add(auth.MaxSessionAge - time.Minute)
	if _, err := s.Lookup(ctx, tok); err != nil {
		t.Fatalf("lookup on day 30 = %v", err)
	}
	now = now.Add(2 * time.Minute)
	if _, err := s.Lookup(ctx, tok); !errors.Is(err, auth.ErrSessionExpired) {
		t.Fatalf("lookup after 30 days = %v", err)
	}
	if n, err := s.DeleteExpired(ctx); err != nil || n != 2 {
		t.Fatalf("deleted = %d, %v", n, err)
	}

	tok3, _, _ := s.Create(ctx, id, "x")
	ident, _ = s.Lookup(ctx, tok3)
	if err := s.Revoke(ctx, ident.SessionID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Lookup(ctx, tok3); !errors.Is(err, auth.ErrUnknownSession) {
		t.Fatalf("lookup after revoke = %v", err)
	}
	if _, err := s.Lookup(ctx, "not-a-token"); !errors.Is(err, auth.ErrUnknownSession) {
		t.Fatalf("unknown token = %v", err)
	}
}
