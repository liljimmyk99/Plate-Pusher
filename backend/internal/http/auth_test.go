package http

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/ratelimit"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// loginBody returns the JSON body of a sign-in as user with the password pass.
func loginBody(user, pass string) string {
	b, _ := json.Marshal(map[string]string{"username": user, "password": pass})
	return string(b)
}

// login signs in to a as user with the password pass and returns the result. Any
// status but 200 fails t.
func login(t *testing.T, a *testAPI, user, pass string) api.LoginResult {
	t.Helper()
	rec := a.call("POST", "/v1/auth/login", "", loginBody(user, pass))
	if rec.Code != http.StatusOK {
		t.Fatalf("login = %d %s", rec.Code, rec.Body)
	}
	var res api.LoginResult
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	return res
}

func TestLoginMeLogout(t *testing.T) {
	a := newTestAPI(t)
	res := login(t, a, "Member", testPassword) // username is case-insensitive
	if res.Token == "" || res.User.Username != "member" || res.MustChangePassword || res.ExpiresAt == nil {
		t.Fatalf("result = %+v", res)
	}
	if d := time.Until(*res.ExpiresAt); d < 29*24*time.Hour || d > 30*24*time.Hour {
		t.Fatalf("expires in %v", d)
	}
	if rec := a.call("GET", "/v1/me", res.Token, ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"username":"member"`) {
		t.Fatalf("me = %d %s", rec.Code, rec.Body)
	}
	if rec := a.call("POST", "/v1/auth/logout", res.Token, ""); rec.Code != http.StatusNoContent {
		t.Fatalf("logout = %d %s", rec.Code, rec.Body)
	}
	wantError(t, a.call("GET", "/v1/me", res.Token, ""), 401, api.ErrorErrorCodeUnauthenticated)
	// Signing out one device leaves the others.
	if rec := a.call("GET", "/v1/me", tokMember, ""); rec.Code != 200 {
		t.Fatalf("other session = %d", rec.Code)
	}
	var stored int
	if err := a.db.QueryRow(`SELECT count(*) FROM sessions WHERE token_hash = ?`, []byte(res.Token)).Scan(&stored); err != nil || stored != 0 {
		t.Fatalf("the plain token is stored: %d, %v", stored, err)
	}
}

func TestLoginFailuresAreIndistinguishable(t *testing.T) {
	a := newTestAPI(t)
	wrong := a.call("POST", "/v1/auth/login", "", loginBody("member", "not the password"))
	unknown := a.call("POST", "/v1/auth/login", "", loginBody("nobody", "not the password"))
	wantError(t, wrong, 401, api.ErrorErrorCodeInvalidCredentials)
	wantError(t, unknown, 401, api.ErrorErrorCodeInvalidCredentials)
	if wrong.Body.String() != unknown.Body.String() {
		t.Fatalf("bodies differ:\n%s\n%s", wrong.Body, unknown.Body)
	}
	wantError(t, a.call("POST", "/v1/auth/login", "", `{"username":"member"}`), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("POST", "/v1/auth/login", "", `{"username":"","password":"x"}`), 400, api.ErrorErrorCodeInvalidRequest)
}

func TestLoginIsRateLimitedPerUsername(t *testing.T) {
	a := newTestAPIWith(t, func(_ *sql.DB, d *Deps) {
		d.Limits = &Limits{PerIP: ratelimit.Rule{Rate: 1000, Burst: 1000}, PerUser: ratelimit.Rule{Rate: 1000, Burst: 1000},
			Expensive: ratelimit.Rule{Rate: 1000, Burst: 1000}, Login: ratelimit.Rule{Rate: 0.001, Burst: 3}}
	})
	for range 3 {
		wantError(t, a.call("POST", "/v1/auth/login", "", loginBody("Nobody", "x")), 401, api.ErrorErrorCodeInvalidCredentials)
	}
	rec := a.call("POST", "/v1/auth/login", "", loginBody("nobody", "x"))
	wantError(t, rec, 429, api.ErrorErrorCodeRateLimited)
	if rec.Header().Get("Retry-After") == "" {
		t.Error("no Retry-After")
	}
	// Another username is unaffected.
	if rec := a.call("POST", "/v1/auth/login", "", loginBody("member", testPassword)); rec.Code != 200 {
		t.Fatalf("other user = %d", rec.Code)
	}
}

func TestChangePassword(t *testing.T) {
	a := newTestAPI(t)
	other := login(t, a, "member", testPassword) // a second device
	const newPass = "an entirely new password"
	// body returns the JSON body of a password change from cur to next.
	body := func(cur, next string) string {
		b, _ := json.Marshal(map[string]string{"current_password": cur, "new_password": next})
		return string(b)
	}
	wantError(t, a.call("POST", "/v1/auth/password", "", body(testPassword, newPass)), 401, api.ErrorErrorCodeUnauthenticated)
	wantError(t, a.call("POST", "/v1/auth/password", tokMember, body("wrong current", newPass)), 401, api.ErrorErrorCodeInvalidCredentials)
	rec := a.call("POST", "/v1/auth/password", tokMember, body(testPassword, "short"))
	wantError(t, rec, 400, api.ErrorErrorCodeWeakPassword)
	if !strings.Contains(rec.Body.String(), "new_password") {
		t.Errorf("no field detail: %s", rec.Body)
	}
	wantError(t, a.call("POST", "/v1/auth/password", tokMember, `{"new_password":"`+newPass+`"}`), 400, api.ErrorErrorCodeInvalidRequest)

	rec = a.call("POST", "/v1/auth/password", tokMember, body(testPassword, newPass))
	if rec.Code != 200 {
		t.Fatalf("change = %d %s", rec.Code, rec.Body)
	}
	var res api.LoginResult
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if res.Token == "" || res.Token == tokMember || res.MustChangePassword {
		t.Fatalf("result = %+v", res)
	}
	// Every other session, this one's old token included, is revoked; the new one works.
	wantError(t, a.call("GET", "/v1/me", tokMember, ""), 401, api.ErrorErrorCodeUnauthenticated)
	wantError(t, a.call("GET", "/v1/me", other.Token, ""), 401, api.ErrorErrorCodeUnauthenticated)
	if rec := a.call("GET", "/v1/me", res.Token, ""); rec.Code != 200 {
		t.Fatalf("new token = %d", rec.Code)
	}
	wantError(t, a.call("POST", "/v1/auth/login", "", loginBody("member", testPassword)), 401, api.ErrorErrorCodeInvalidCredentials)
	login(t, a, "member", newPass)
}

func TestMustChangePasswordGate(t *testing.T) {
	a := newTestAPI(t)
	hash, _ := auth.NewHasher(auth.TestParams, 1).Hash(testPassword)
	if _, err := store.AddUser(context.Background(), a.db, store.NewUser{Username: "newbie", PasswordHash: hash,
		MustChangePassword: true, Role: store.RoleMember}); err != nil {
		t.Fatal(err)
	}
	res := login(t, a, "newbie", testPassword)
	if !res.MustChangePassword || !res.User.MustChangePassword {
		t.Fatalf("flag not set: %+v", res)
	}
	// Every route but me, password and logout is refused, even unknown ones.
	wantError(t, a.call("GET", "/v1/routines", res.Token, ""), 403, api.ErrorErrorCodePasswordChangeRequired)
	wantError(t, a.call("GET", "/v1/admin/status", res.Token, ""), 403, api.ErrorErrorCodePasswordChangeRequired)
	if rec := a.call("GET", "/v1/me", res.Token, ""); rec.Code != 200 {
		t.Fatalf("me while gated = %d", rec.Code)
	}
	wantError(t, a.call("POST", "/v1/auth/password", res.Token, `{"current_password":"`+testPassword+`","new_password":"short"}`),
		400, api.ErrorErrorCodeWeakPassword)
	rec := a.call("POST", "/v1/auth/password", res.Token, `{"current_password":"`+testPassword+`","new_password":"my own new password"}`)
	if rec.Code != 200 {
		t.Fatalf("change = %d %s", rec.Code, rec.Body)
	}
	var next api.LoginResult
	_ = json.Unmarshal(rec.Body.Bytes(), &next)
	if next.MustChangePassword {
		t.Fatal("flag still set")
	}
	// Past the gate: a real route answers, and an unknown one is a plain 404, not 403.
	if rec := a.call("GET", "/v1/routines", next.Token, ""); rec.Code != 200 {
		t.Fatalf("routines after change = %d %s", rec.Code, rec.Body)
	}
	if rec := a.call("GET", "/v1/no-such-route", next.Token, ""); rec.Code != 404 {
		t.Fatalf("after change = %d %s", rec.Code, rec.Body)
	}
	// The old token was revoked with the change.
	wantError(t, a.call("GET", "/v1/me", res.Token, ""), 401, api.ErrorErrorCodeUnauthenticated)
	if login(t, a, "newbie", "my own new password").MustChangePassword {
		t.Fatal("flag still set at next sign-in")
	}
}

// The session records a short device label from the user agent, never the raw string.
func TestLoginStoresDeviceLabel(t *testing.T) {
	a := newTestAPI(t)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/v1/auth/login", strings.NewReader(loginBody("member", testPassword)))
	req.Header.Set("Content-Type", "application/json")
	const ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
	req.Header.Set("User-Agent", ua)
	a.h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("login = %d", rec.Code)
	}
	var label string
	if err := a.db.QueryRow(`SELECT device_label FROM sessions ORDER BY id DESC LIMIT 1`).Scan(&label); err != nil || label != "iPhone · Safari" {
		t.Fatalf("label = %q, %v", label, err)
	}
}

func TestSessionExpiresAfter30Days(t *testing.T) {
	a := newTestAPI(t)
	res := login(t, a, "member", testPassword)
	old := time.Now().Add(-31 * 24 * time.Hour).UTC().Format("2006-01-02T15:04:05.000Z")
	if _, err := a.db.Exec(`UPDATE sessions SET created_at = ?, last_used_at = ?`, old, time.Now().UTC().Format("2006-01-02T15:04:05.000Z")); err != nil {
		t.Fatal(err)
	}
	// Using it recently does not extend it: the 30 days count from creation.
	wantError(t, a.call("GET", "/v1/me", res.Token, ""), 401, api.ErrorErrorCodeSessionExpired)
	almost := time.Now().Add(-29 * 24 * time.Hour).UTC().Format("2006-01-02T15:04:05.000Z")
	if _, err := a.db.Exec(`UPDATE sessions SET created_at = ?`, almost); err != nil {
		t.Fatal(err)
	}
	if rec := a.call("GET", "/v1/me", res.Token, ""); rec.Code != 200 {
		t.Fatalf("29 days old = %d", rec.Code)
	}
}

// No response and no log line may contain a password, a hash or a token.
func TestNoSecretsInResponsesOrLogs(t *testing.T) {
	var logs bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })

	a := newTestAPI(t)
	const secret = "a secret nobody may see"
	var all strings.Builder
	// record adds the text of rec to all, the output searched for secrets.
	record := func(rec interface{ String() string }) { all.WriteString(rec.String()) }

	res := login(t, a, "member", testPassword)
	for _, r := range []struct{ m, p, tok, body string }{
		{"POST", "/v1/auth/login", "", loginBody("member", secret)},
		{"POST", "/v1/auth/login", "", loginBody("ghost", secret)},
		{"GET", "/v1/me", res.Token, ""},
		{"POST", "/v1/auth/password", tokMember, `{"current_password":"` + secret + `","new_password":"` + secret + `"}`},
		{"POST", "/v1/auth/password", tokMember, `{"current_password":"` + testPassword + `","new_password":"short"}`},
		{"GET", "/v1/me", "bogus-token-value", ""},
	} {
		rec := a.call(r.m, r.p, r.tok, r.body)
		record(rec.Body)
	}
	var hash string
	_ = a.db.QueryRow(`SELECT password_hash FROM users WHERE username = 'member'`).Scan(&hash)
	out := all.String() + logs.String()
	for _, bad := range []string{secret, testPassword, "$argon2id", res.Token, "bogus-token-value", "ghost"} {
		if strings.Contains(out, bad) {
			t.Errorf("output contains %q", bad)
		}
	}
	if hash == "" || !strings.HasPrefix(hash, "$argon2id$") {
		t.Fatalf("stored hash = %q", hash)
	}
	if strings.Contains(out, hash) {
		t.Error("the stored hash leaked")
	}
}

// bigLimits returns limits too high for a test to reach, except the lock-out: 15
// minutes after 3 failures.
func bigLimits() Limits {
	big := ratelimit.Rule{Rate: 1000, Burst: 1000}
	return Limits{PerIP: big, PerUser: big, Expensive: big, Login: big,
		Lockout: ratelimit.LockoutRule{Threshold: 3, Duration: 15 * time.Minute}}
}

func TestLoginLockoutAfterRepeatedFailures(t *testing.T) {
	a, clock := newLimitedAPI(t, bigLimits())
	for range 3 {
		wantError(t, a.call("POST", "/v1/auth/login", "", loginBody("member", "wrong")), 401, api.ErrorErrorCodeInvalidCredentials)
	}
	// Locked: even the right password is refused, and an unknown name behaves the same.
	rec := a.call("POST", "/v1/auth/login", "", loginBody("Member", testPassword))
	wantError(t, rec, 429, api.ErrorErrorCodeRateLimited)
	if rec.Header().Get("Retry-After") != "900" {
		t.Errorf("Retry-After = %q", rec.Header().Get("Retry-After"))
	}
	for range 3 {
		a.call("POST", "/v1/auth/login", "", loginBody("nobody", "wrong"))
	}
	unknown := a.call("POST", "/v1/auth/login", "", loginBody("nobody", "wrong"))
	wantError(t, unknown, 429, api.ErrorErrorCodeRateLimited)
	if unknown.Body.String() != rec.Body.String() || unknown.Header().Get("Retry-After") != rec.Header().Get("Retry-After") {
		t.Fatalf("locked known and unknown users differ:\n%s\n%s", rec.Body, unknown.Body)
	}
	clock.Add(15 * time.Minute)
	if rec := a.call("POST", "/v1/auth/login", "", loginBody("member", testPassword)); rec.Code != 200 {
		t.Fatalf("after the lock-out = %d", rec.Code)
	}
}

// The production rule: 10 failures in a row lock a username for 15 minutes.
func TestDefaultLockoutIsTenFailuresForFifteenMinutes(t *testing.T) {
	l := bigLimits()
	l.Lockout = DefaultLimits.Lockout
	a, clock := newLimitedAPI(t, l)
	for i := range 10 {
		wantError(t, a.call("POST", "/v1/auth/login", "", loginBody("member", "wrong")), 401, api.ErrorErrorCodeInvalidCredentials)
		_ = i
	}
	wantError(t, a.call("POST", "/v1/auth/login", "", loginBody("member", testPassword)), 429, api.ErrorErrorCodeRateLimited)
	clock.Add(15*time.Minute - time.Second)
	wantError(t, a.call("POST", "/v1/auth/login", "", loginBody("member", testPassword)), 429, api.ErrorErrorCodeRateLimited)
	clock.Add(time.Second)
	if rec := a.call("POST", "/v1/auth/login", "", loginBody("member", testPassword)); rec.Code != 200 {
		t.Fatalf("after 15 minutes = %d", rec.Code)
	}
}

func TestLoginSuccessResetsFailureCount(t *testing.T) {
	a, _ := newLimitedAPI(t, bigLimits())
	for range 2 {
		a.call("POST", "/v1/auth/login", "", loginBody("member", "wrong"))
	}
	if rec := a.call("POST", "/v1/auth/login", "", loginBody("member", testPassword)); rec.Code != 200 {
		t.Fatalf("login = %d", rec.Code)
	}
	for range 2 {
		wantError(t, a.call("POST", "/v1/auth/login", "", loginBody("member", "wrong")), 401, api.ErrorErrorCodeInvalidCredentials)
	}
}

func TestLoginIsLimitedPerIP(t *testing.T) {
	l := bigLimits()
	l.PerIP = ratelimit.Rule{Rate: 0.001, Burst: 2}
	a, _ := newLimitedAPI(t, l)
	for range 2 {
		a.send("POST", "/v1/auth/login", "", "203.0.113.9", strings.NewReader(loginBody("a", "b")), 0)
	}
	wantRateLimited(t, a.send("POST", "/v1/auth/login", "", "203.0.113.9", strings.NewReader(loginBody("c", "d")), 0), "1000")
}

func TestLoginFailureLogsLeakNothing(t *testing.T) {
	logs := captureLogs(t)
	a, _ := newLimitedAPI(t, bigLimits())
	a.call("POST", "/v1/auth/login", "", loginBody("secretname", "hunter2hunter2"))
	a.call("POST", "/v1/auth/login", "", loginBody("member", "hunter2hunter2"))
	for range 3 {
		a.call("POST", "/v1/auth/login", "", loginBody("member", "hunter2hunter2"))
	}
	got := events(t, logs, "auth_failure")
	if len(got) < 5 {
		t.Fatalf("got %d auth_failure events", len(got))
	}
	if reasons := logs.String(); !strings.Contains(reasons, `"reason":"rate_limited"`) {
		t.Errorf("no rate_limited event:\n%s", reasons)
	}
	for _, s := range []string{"secretname", "hunter2hunter2"} {
		if strings.Contains(logs.String(), s) {
			t.Errorf("log leaks %q", s)
		}
	}
}
