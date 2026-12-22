package http

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// testPassword is the password of both seeded users.
const testPassword = "correct horse battery"

const (
	tokAdmin  = "tok-admin"
	tokMember = "tok-member"
	tokStray  = "tok-not-in-sessions" // never issued
)

// testAPI is a router over a fresh database with an admin and a member.
type testAPI struct {
	t  *testing.T
	db *sql.DB
	h  http.Handler
}

// newTestAPI returns a test API with the default dependencies, set up through t.
func newTestAPI(t *testing.T) *testAPI { return newTestAPIWith(t, nil) }

// newTestAPIWith returns the API on a new database with an admin and a member,
// each with a session token the tests know. tweak, when not nil, gets the
// database and can change the router's dependencies first. A setup error fails
// t.
func newTestAPIWith(t *testing.T, tweak func(*sql.DB, *Deps)) *testAPI {
	t.Helper()
	db := store.NewTestDB(t)
	hasher := auth.NewHasher(auth.TestParams, 2)
	hash, err := hasher.Hash(testPassword)
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range []struct{ name, token string }{{"admin", tokAdmin}, {"member", tokMember}} {
		id, err := store.AddUser(context.Background(), db, store.NewUser{
			Username: u.name, PasswordHash: hash, DisplayName: "Test " + u.name, Role: u.name,
		})
		if err != nil {
			t.Fatal(err)
		}
		// A session with a known token, so tests can send it as the bearer.
		sum := sha256.Sum256([]byte(u.token))
		if _, err := db.Exec(`INSERT INTO sessions (user_id, token_hash) VALUES (?, ?)`, id, sum[:]); err != nil {
			t.Fatal(err)
		}
	}
	deps := Deps{Version: "test", Data: db, Now: time.Now, Hasher: hasher, Authn: auth.Middleware(store.Sessions{DB: db})}
	if tweak != nil {
		tweak(db, &deps)
	}
	h := NewRouter(deps)
	return &testAPI{t: t, db: db, h: h}
}

// call sends body (a JSON string; "" sends none) to path with method, and token
// as the bearer ("" sends none), and returns the response.
func (a *testAPI) call(method, path, token, body string) *httptest.ResponseRecorder {
	a.t.Helper()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	a.h.ServeHTTP(rec, req)
	return rec
}

// do sends an empty JSON object to path with method and token on a test API of
// its own, set up through t, and returns the response.
func do(t *testing.T, method, path, token string) *httptest.ResponseRecorder {
	t.Helper()
	return newTestAPI(t).call(method, path, token, "{}")
}

// wantError fails t unless rec is a JSON error with this status and code, and a
// message.
func wantError(t *testing.T, rec *httptest.ResponseRecorder, status int, code api.ErrorErrorCode) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status = %d, want %d (%s)", rec.Code, status, rec.Body)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Fatalf("content-type = %q", ct)
	}
	var e api.Error
	if err := json.Unmarshal(rec.Body.Bytes(), &e); err != nil {
		t.Fatal(err)
	}
	if e.Error.Code != code || e.Error.Message == "" {
		t.Fatalf("body = %s", rec.Body)
	}
}

func TestMissingOrInvalidTokenIs401(t *testing.T) {
	wantError(t, do(t, "GET", "/v1/me", ""), http.StatusUnauthorized, api.ErrorErrorCodeUnauthenticated)
	wantError(t, do(t, "GET", "/v1/me", "garbage"), http.StatusUnauthorized, api.ErrorErrorCodeUnauthenticated)
	wantError(t, do(t, "GET", "/v1/admin/status", ""), http.StatusUnauthorized, api.ErrorErrorCodeUnauthenticated)
}

func TestUnknownTokenIs401(t *testing.T) {
	wantError(t, do(t, "GET", "/v1/me", tokStray), http.StatusUnauthorized, api.ErrorErrorCodeUnauthenticated)
	wantError(t, do(t, "POST", "/v1/auth/logout", tokStray), http.StatusUnauthorized, api.ErrorErrorCodeUnauthenticated)
}

func TestMemberOnAdminRouteIs403(t *testing.T) {
	wantError(t, do(t, "GET", "/v1/admin/status", tokMember), http.StatusForbidden, api.ErrorErrorCodeAdminRequired)
	wantError(t, do(t, "POST", "/v1/admin/users", tokMember), http.StatusForbidden, api.ErrorErrorCodeAdminRequired)
}

// Tailscale is the network layer only: its identity headers never authenticate.
func TestTailscaleHeadersGrantNothing(t *testing.T) {
	a := newTestAPI(t)
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/v1/me", nil)
	req.Header.Set("Tailscale-User-Login", "admin")
	req.Header.Set("Tailscale-User-Name", "admin")
	a.h.ServeHTTP(rec, req)
	wantError(t, rec, http.StatusUnauthorized, api.ErrorErrorCodeUnauthenticated)
}

// Routes in the spec that aren't built yet answer 501, but only after auth.
func TestUnimplementedRoutesNeedAuth(t *testing.T) {
	a := newTestAPI(t)
	s := &Server{}
	if _, err := s.Unimplemented.GetMe(context.Background(), api.GetMeRequestObject{}); err != api.ErrNotImplemented {
		t.Fatalf("stub err = %v", err)
	}
	wantError(t, a.call("GET", "/v1/me", "", ""), http.StatusUnauthorized, api.ErrorErrorCodeUnauthenticated)
}

func TestGetMeReturnsCurrentUser(t *testing.T) {
	for tok, role := range map[string]string{tokAdmin: "admin", tokMember: "member"} {
		rec := do(t, "GET", "/v1/me", tok)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d (%s)", rec.Code, rec.Body)
		}
		var me api.Me
		if err := json.Unmarshal(rec.Body.Bytes(), &me); err != nil {
			t.Fatal(err)
		}
		if string(me.Role) != role || me.Id == "" || me.Username != role || me.DisplayName.MustGet() != "Test "+role || me.Onboarded {
			t.Fatalf("me = %+v", me)
		}
	}
}

func TestHealthzNeedsNoToken(t *testing.T) {
	if rec := do(t, "GET", "/healthz", ""); rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
}

// The admin check is a path prefix in the auth middleware. Unclean paths
// never reach an admin handler: the router redirects them to the clean path,
// which the check then refuses (docs/security.md, Exposure audit).
func TestAdminCheckSurvivesUncleanPaths(t *testing.T) {
	a := newTestAPI(t)
	for _, p := range []string{"//v1/admin/status", "/v1//admin/status", "/v1/./admin/status", "/v1/admin/../admin/status", "/v1/x/../admin/status"} {
		rec := a.call("GET", p, tokMember, "")
		switch {
		case rec.Code == http.StatusForbidden:
		case rec.Code >= 300 && rec.Code < 400:
			loc := rec.Header().Get("Location")
			if loc != "/v1/admin/status" {
				t.Fatalf("%s: redirect to %q", p, loc)
			}
			wantError(t, a.call("GET", loc, tokMember, ""), http.StatusForbidden, api.ErrorErrorCodeAdminRequired)
		default:
			t.Fatalf("%s: status %d (%s)", p, rec.Code, rec.Body)
		}
	}
}
