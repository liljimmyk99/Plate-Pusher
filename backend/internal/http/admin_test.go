package http

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/backup"
)

// loginFull signs in to a with username and password, and returns the status
// code and the decoded result (zero on a refusal). A body that can't be encoded
// fails t.
func loginFull(t *testing.T, a *testAPI, username, password string) (int, api.LoginResult) {
	t.Helper()
	rec := a.call("POST", "/v1/auth/login", "", jsonOf(t, map[string]string{"username": username, "password": password}))
	var res api.LoginResult
	json.Unmarshal(rec.Body.Bytes(), &res)
	return rec.Code, res
}

func TestMembersGet403FromEveryAdminRoute(t *testing.T) {
	a := newTestAPI(t)
	for _, c := range [][2]string{{"GET", "/v1/admin/users"}, {"POST", "/v1/admin/users"}, {"POST", "/v1/admin/users/1/password"}, {"GET", "/v1/admin/status"}} {
		wantError(t, a.call(c[0], c[1], tokMember, `{}`), 403, api.ErrorErrorCodeAdminRequired)
		wantError(t, a.call(c[0], c[1], "", `{}`), 401, api.ErrorErrorCodeUnauthenticated)
	}
}

func TestAdminAddsAUserWhoMustChangePassword(t *testing.T) {
	a := newTestAPI(t)
	var list api.AdminUserList
	a.jsonCall("GET", "/v1/admin/users", tokAdmin, nil, 200, &list)
	if len(list.Items) != 2 || list.Items[0].Username != "admin" || list.Items[0].Role != "admin" || !list.Items[0].LastActive.IsSpecified() {
		t.Fatalf("list = %+v", list)
	}
	if strings.Contains(a.call("GET", "/v1/admin/users", tokAdmin, "").Body.String(), "hash") {
		t.Fatal("the list mentions a hash")
	}

	var u api.AdminUser
	a.jsonCall("POST", "/v1/admin/users", tokAdmin, map[string]any{"username": "  Newbie ", "display_name": "New Person", "password": "a long enough pass"}, 201, &u)
	if u.Username != "Newbie" || u.Role != "member" || !u.MustChangePassword || u.DisplayName.MustGet() != "New Person" || !u.LastActive.IsNull() {
		t.Fatalf("created = %+v", u)
	}
	// The password is hashed (never stored or returned), the account is seeded, and it can sign in.
	var hash string
	a.db.QueryRow(`SELECT password_hash FROM users WHERE username = 'Newbie'`).Scan(&hash)
	if !strings.HasPrefix(hash, "$argon2id$") || strings.Contains(hash, "a long enough pass") {
		t.Fatalf("hash = %q", hash)
	}
	var n int
	a.db.QueryRow(`SELECT count(*) FROM muscle_groups WHERE user_id = ?`, u.Id).Scan(&n)
	if n != 6 {
		t.Fatalf("seeded groups = %d", n)
	}
	code, res := loginFull(t, a, "newbie", "a long enough pass")
	if code != 200 || !res.User.MustChangePassword {
		t.Fatalf("login = %d %+v", code, res)
	}
	// Until they choose their own, every route but password/logout/me is refused.
	wantError(t, a.call("GET", "/v1/muscle-groups", res.Token, ""), 403, api.ErrorErrorCodePasswordChangeRequired)
	var changed api.LoginResult
	a.jsonCall("POST", "/v1/auth/password", res.Token, map[string]string{"current_password": "a long enough pass", "new_password": "something else entirely"}, 200, &changed)
	if changed.User.MustChangePassword {
		t.Fatal("still must change")
	}
	a.jsonCall("GET", "/v1/muscle-groups", changed.Token, nil, 200, nil)

	// Without the forced change, and as an admin.
	a.jsonCall("POST", "/v1/admin/users", tokAdmin, map[string]any{"username": "boss", "password": "another long password", "role": "admin", "must_change_password": false}, 201, &u)
	if u.Role != "admin" || u.MustChangePassword {
		t.Fatalf("admin = %+v", u)
	}
	a.jsonCall("GET", "/v1/admin/users", tokAdmin, nil, 200, &list)
	if len(list.Items) != 4 {
		t.Fatalf("users = %d", len(list.Items))
	}
}

func TestAdminAddUserValidation(t *testing.T) {
	a := newTestAPI(t)
	wantError(t, a.call("POST", "/v1/admin/users", tokAdmin, `{"username":"x","password":"short"}`), 400, api.ErrorErrorCodeWeakPassword)
	wantError(t, a.call("POST", "/v1/admin/users", tokAdmin, jsonOf(t, map[string]any{"username": "x", "password": strings.Repeat("a", 300)})), 400, api.ErrorErrorCodeWeakPassword)
	wantError(t, a.call("POST", "/v1/admin/users", tokAdmin, `{"username":"   ","password":"a long enough pass"}`), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("POST", "/v1/admin/users", tokAdmin, `{"username":"x","password":"a long enough pass","role":"owner"}`), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("POST", "/v1/admin/users", tokAdmin, `{"password":"a long enough pass"}`), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("POST", "/v1/admin/users", tokAdmin, `{"username":"MEMBER","password":"a long enough pass"}`), 409, "username_taken")
}

func TestAdminResetsAPassword(t *testing.T) {
	a := newTestAPI(t)
	var list api.AdminUserList
	a.jsonCall("GET", "/v1/admin/users", tokAdmin, nil, 200, &list)
	member := list.Items[1].Id
	// The member's session works, then a reset signs them out everywhere.
	a.jsonCall("GET", "/v1/me", tokMember, nil, 200, nil)
	a.jsonCall("POST", "/v1/admin/users/"+member+"/password", tokAdmin, map[string]any{"password": "brand new password"}, 204, nil)
	wantError(t, a.call("GET", "/v1/me", tokMember, ""), 401, api.ErrorErrorCodeUnauthenticated)
	code, res := loginFull(t, a, "member", testPassword)
	if code != 401 {
		t.Fatalf("old password still works: %d", code)
	}
	code, res = loginFull(t, a, "member", "brand new password")
	if code != 200 || !res.User.MustChangePassword {
		t.Fatalf("new password: %d %+v", code, res.User)
	}
	// Optional: no forced change.
	a.jsonCall("POST", "/v1/admin/users/"+member+"/password", tokAdmin, map[string]any{"password": "yet another password", "must_change_password": false}, 204, nil)
	if _, res = loginFull(t, a, "member", "yet another password"); res.User.MustChangePassword {
		t.Fatal("forced a change that wasn't asked for")
	}
	wantError(t, a.call("POST", "/v1/admin/users/"+member+"/password", tokAdmin, `{"password":"short"}`), 400, api.ErrorErrorCodeWeakPassword)
	wantError(t, a.call("POST", "/v1/admin/users/99999/password", tokAdmin, `{"password":"long enough password"}`), 404, api.ErrorErrorCodeNotFound)
	wantError(t, a.call("POST", "/v1/admin/users/abc/password", tokAdmin, `{"password":"long enough password"}`), 404, api.ErrorErrorCodeNotFound)
}

func TestAdminStatusMatchesTheRunningServer(t *testing.T) {
	var clock = time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	a := newTestAPIWith(t, func(_ *sql.DB, d *Deps) {
		d.Version = "9.9.9+abc"
		d.Now = func() time.Time { return clock }
	})
	var st api.AdminStatus
	a.jsonCall("GET", "/v1/admin/status", tokAdmin, nil, 200, &st)
	var pages, size int64
	a.db.QueryRow(`PRAGMA page_count`).Scan(&pages)
	a.db.QueryRow(`PRAGMA page_size`).Scan(&size)
	if st.Version != "9.9.9+abc" || st.UptimeSeconds != 0 || int64(st.DatabaseSizeBytes) != pages*size || st.DatabaseSizeBytes == 0 || !st.LastBackup.IsNull() || st.BackupsEnabled {
		t.Fatalf("status = %+v (want size %d)", st, pages*size)
	}
	if !st.StartedAt.Equal(clock) {
		t.Fatalf("started_at = %v", st.StartedAt)
	}
	// Time passes: uptime follows it. Data is added: the size follows.
	clock = clock.Add(3*time.Hour + 5*time.Minute)
	importLog(t, a, exportLog, "Row", "Squat")
	a.jsonCall("GET", "/v1/admin/status", tokAdmin, nil, 200, &st)
	a.db.QueryRow(`PRAGMA page_count`).Scan(&pages)
	if st.UptimeSeconds != 3*3600+5*60 || int64(st.DatabaseSizeBytes) != pages*size {
		t.Fatalf("status = %+v (want size %d)", st, pages*size)
	}
	wantError(t, a.call("GET", "/v1/admin/status", tokMember, ""), 403, api.ErrorErrorCodeAdminRequired)
}

// With a backup folder, Status says backups are on and reports the newest
// snapshot's time and size; before the first one, last_backup is null.
func TestAdminStatusShowsTheLatestBackup(t *testing.T) {
	dir := t.TempDir()
	var db *sql.DB
	a := newTestAPIWith(t, func(d *sql.DB, deps *Deps) { deps.BackupDir = dir; db = d })
	var st api.AdminStatus
	a.jsonCall("GET", "/v1/admin/status", tokAdmin, nil, 200, &st)
	if !st.BackupsEnabled || !st.LastBackup.IsNull() {
		t.Fatalf("before any backup: %+v", st)
	}
	at := time.Date(2026, 12, 2, 3, 0, 0, 0, time.UTC)
	backup.Run(context.Background(), db, dir, at.AddDate(0, 0, -1))
	snap, err := backup.Run(context.Background(), db, dir, at)
	if err != nil {
		t.Fatal(err)
	}
	a.jsonCall("GET", "/v1/admin/status", tokAdmin, nil, 200, &st)
	last, err := st.LastBackup.Get()
	if err != nil || !last.At.Equal(at) || int64(last.SizeBytes) != snap.Size {
		t.Fatalf("last_backup = %+v, %v (want %v, %d)", last, err, at, snap.Size)
	}
}
