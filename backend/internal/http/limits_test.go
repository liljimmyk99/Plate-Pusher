package http

import (
	"database/sql"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/clientip"
	"github.com/liljimmyk99/plate-pusher/backend/internal/ratelimit"
)

// fakeClock is a settable Now for the limiters.
type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

// Now returns the clock's current time.
func (c *fakeClock) Now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }

// Add moves the clock forward by d.
func (c *fakeClock) Add(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

// newLimitedAPI returns a test API with the limits l, set up through t, and the
// fake clock it runs on.
func newLimitedAPI(t *testing.T, l Limits) (*testAPI, *fakeClock) {
	clock := &fakeClock{t: time.Date(2026, 11, 7, 12, 0, 0, 0, time.UTC)}
	a := newTestAPIWith(t, func(_ *sql.DB, d *Deps) {
		d.Limits = &l
		d.Now = clock.Now
	})
	return a, clock
}

// send is call with a client ip, as Caddy sets it ("" sends none), and a body
// reader whose length is declared as size. method, path and token are as for
// call, and it returns the response.
func (a *testAPI) send(method, path, token, ip string, body io.Reader, size int64) *httptest.ResponseRecorder {
	a.t.Helper()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, path, body)
	req.ContentLength = size
	req.Header.Set("Content-Type", "application/json")
	if ip != "" {
		req.Header.Set("X-Forwarded-For", ip)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	a.h.ServeHTTP(rec, req)
	return rec
}

func TestOversizedBodyIs413BeforeAuth(t *testing.T) {
	a := newTestAPI(t)
	big := strings.Repeat("x", int(maxBody)+1)
	// Content-Length over the cap: refused before the token is even looked at.
	wantError(t, a.send("POST", "/v1/auth/login", "", "", strings.NewReader(big), int64(len(big))),
		http.StatusRequestEntityTooLarge, api.ErrorErrorCodeRequestTooLarge)
}

func TestOversizedBodyWithoutLengthIs413(t *testing.T) {
	a := newTestAPI(t)
	// A valid JSON prefix that never ends inside the cap, sent with no
	// Content-Length (chunked): the cap trips while the body is decoded.
	body := `{"username":"` + strings.Repeat("x", int(maxBody)) + `"}`
	wantError(t, a.send("POST", "/v1/auth/login", "", "", strings.NewReader(body), -1),
		http.StatusRequestEntityTooLarge, api.ErrorErrorCodeRequestTooLarge)
}

// wantRateLimited fails t unless rec is a 429 rate_limited error whose
// Retry-After header is retryAfter.
func wantRateLimited(t *testing.T, rec *httptest.ResponseRecorder, retryAfter string) {
	t.Helper()
	wantError(t, rec, http.StatusTooManyRequests, api.ErrorErrorCodeRateLimited)
	if got := rec.Header().Get("Retry-After"); got != retryAfter {
		t.Fatalf("Retry-After = %q, want %q", got, retryAfter)
	}
}

func TestPerIPLimitAppliesBeforeAuth(t *testing.T) {
	a, clock := newLimitedAPI(t, Limits{
		PerIP:     ratelimit.Rule{Rate: 0.5, Burst: 3},
		PerUser:   ratelimit.Rule{Rate: 100, Burst: 100},
		Expensive: ratelimit.Rule{Rate: 100, Burst: 100},
	})
	for range 3 {
		wantError(t, a.send("GET", "/v1/me", "garbage", "203.0.113.7", nil, 0), http.StatusUnauthorized, api.ErrorErrorCodeUnauthenticated)
	}
	// Bad tokens used the burst; now even a good one is refused, without verifying.
	wantRateLimited(t, a.send("GET", "/v1/me", tokMember, "203.0.113.7", nil, 0), "2")
	// Another client is unaffected.
	if rec := a.send("GET", "/v1/me", tokMember, "203.0.113.8", nil, 0); rec.Code != http.StatusOK {
		t.Fatalf("other IP: status = %d", rec.Code)
	}
	clock.Add(2 * time.Second)
	if rec := a.send("GET", "/v1/me", tokMember, "203.0.113.7", nil, 0); rec.Code != http.StatusOK {
		t.Fatalf("after refill: status = %d", rec.Code)
	}
}

func TestPerUserLimitIsPerUser(t *testing.T) {
	a, _ := newLimitedAPI(t, Limits{
		PerIP:     ratelimit.Rule{Rate: 100, Burst: 100},
		PerUser:   ratelimit.Rule{Rate: 1, Burst: 5},
		Expensive: ratelimit.Rule{Rate: 100, Burst: 100},
	})
	// Same IP for both users, so only the per-user bucket can tell them apart.
	for i := range 5 {
		if rec := a.send("GET", "/v1/me", tokMember, "203.0.113.7", nil, 0); rec.Code != http.StatusOK {
			t.Fatalf("request %d: status = %d", i, rec.Code)
		}
	}
	wantRateLimited(t, a.send("GET", "/v1/me", tokMember, "203.0.113.7", nil, 0), "1")
	if rec := a.send("GET", "/v1/me", tokAdmin, "203.0.113.7", nil, 0); rec.Code != http.StatusOK {
		t.Fatalf("other user: status = %d (%s)", rec.Code, rec.Body)
	}
}

func TestExpensiveRoutesHaveATighterLimit(t *testing.T) {
	a, clock := newLimitedAPI(t, Limits{
		PerIP:     ratelimit.Rule{Rate: 100, Burst: 100},
		PerUser:   ratelimit.Rule{Rate: 100, Burst: 100},
		Expensive: ratelimit.Rule{Rate: 0.1, Burst: 2},
	})
	// notLimited fails the test if rec is a 429. The admin user routes arrive in
	// M4; the limit already applies to them, so any other status will do.
	notLimited := func(rec *httptest.ResponseRecorder) {
		t.Helper()
		if rec.Code == http.StatusTooManyRequests {
			t.Fatalf("unexpected 429")
		}
	}
	for range 2 {
		notLimited(a.send("POST", "/v1/admin/users", tokAdmin, "", nil, 0))
	}
	wantRateLimited(t, a.send("POST", "/v1/admin/users", tokAdmin, "", nil, 0), "10")
	// Ordinary routes still work.
	wantOK(t, a.send("GET", "/v1/me", tokAdmin, "", nil, 0))
	clock.Add(10 * time.Second)
	notLimited(a.send("POST", "/v1/admin/users/2/password", tokAdmin, "", nil, 0))
}

func TestPasswordChangeIsAnExpensiveRoute(t *testing.T) {
	if !expensiveRoute(httptest.NewRequest("POST", "/v1/auth/password", nil)) {
		t.Error("changing a password must use the expensive limit")
	}
}

func TestEditUndoIsNotAnExpensiveRoute(t *testing.T) {
	for path, want := range map[string]bool{
		"/v1/imports/1/undo": true, "/v1/imports/1/commit": true,
		"/v1/imports/1/edits/undo": false, "/v1/imports/1/edits/redo": false,
	} {
		if got := expensiveRoute(httptest.NewRequest("POST", path, nil)); got != want {
			t.Errorf("%s = %v, want %v", path, got, want)
		}
	}
}

func TestLibraryShareIsAnExpensiveRoute(t *testing.T) {
	for path, want := range map[string]bool{
		"/v1/shares/library": true, "/v1/exports/backup.json": true, "/v1/exercises/1/share": false,
	} {
		if got := expensiveRoute(httptest.NewRequest("GET", path, nil)); got != want {
			t.Errorf("%s = %v, want %v", path, got, want)
		}
	}
}

// wantOK fails t unless rec has status 200.
func wantOK(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
}

func TestClientIP(t *testing.T) {
	for _, c := range []struct {
		xff  []string
		want string
	}{
		{nil, "192.0.2.1"}, // httptest's RemoteAddr
		{[]string{"203.0.113.7"}, "203.0.113.7"},
		{[]string{"10.0.0.1, 203.0.113.7"}, "203.0.113.7"},
		{[]string{"10.0.0.1", "203.0.113.9 "}, "203.0.113.9"},
	} {
		r := httptest.NewRequest("GET", "/", nil)
		for _, v := range c.xff {
			r.Header.Add("X-Forwarded-For", v)
		}
		if got := clientip.From(r); got != c.want {
			t.Errorf("clientip.From(%q) = %q, want %q", c.xff, got, c.want)
		}
	}
}

// Ordinary responses get a write deadline.
func TestWriteDeadlineCutsOffSlowResponses(t *testing.T) {
	old := writeTimeout
	writeTimeout = 100 * time.Millisecond
	t.Cleanup(func() { writeTimeout = old })

	var l *limiters // rate limiting off; body caps and deadlines only
	srv := httptest.NewServer(l.edge(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f := w.(http.Flusher)
		_, _ = io.WriteString(w, "first,")
		f.Flush()
		time.Sleep(300 * time.Millisecond)
		_, _ = io.WriteString(w, strings.Repeat("x", 1<<20)) // past the socket buffer
		_, _ = io.WriteString(w, ",last")
	})))
	t.Cleanup(srv.Close)
	resp, err := srv.Client().Get(srv.URL + "/v1/me")
	if err != nil {
		return // cut off before the headers: also fine
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err == nil && strings.HasSuffix(string(body), ",last") {
		t.Fatal("ordinary route outlived its write deadline")
	}
}
