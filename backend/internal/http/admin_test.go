package http

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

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
