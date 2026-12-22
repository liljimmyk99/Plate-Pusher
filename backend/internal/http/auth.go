package http

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/logging"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

const maxLoginUsername = 64

// invalidCredentials returns the one 401 body for a wrong username or
// password, which doesn't say which was wrong.
func invalidCredentials() api.Error {
	return newError(api.ErrorErrorCodeInvalidCredentials, "Wrong username or password.")
}

// loginRequest carries the request for security logging; handlers get only the
// context, so the middleware-free login route reads it from the strict
// handler's context via requestFrom.
type requestKey struct{}

// withRequest returns next wrapped to store the HTTP request on the context
// (the login route has no identity, so the handler needs the client address
// for its log line).
func withRequest(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), requestKey{}, r)))
	})
}

// requestFrom returns the HTTP request withRequest stored on ctx, or nil.
func requestFrom(ctx context.Context) *http.Request {
	r, _ := ctx.Value(requestKey{}).(*http.Request)
	return r
}

// logAuthFailure logs a failed sign-in or password check: reason is a
// logging.Reason* name, status the answer's HTTP status and attrs extra log
// attributes. It does nothing when ctx holds no request.
func logAuthFailure(ctx context.Context, reason string, status int, attrs ...any) {
	if r := requestFrom(ctx); r != nil {
		auth.LogFailure(r, reason, status, attrs...)
	}
}

// loginResult starts a session for the user u and returns the sign-in answer
// with its token. ctx cancels the work and holds the request, whose user agent
// names the device.
func (s *Server) loginResult(ctx context.Context, u store.UserAuth) (api.LoginResult, error) {
	label := auth.UnknownDevice
	if r := requestFrom(ctx); r != nil {
		label = auth.DeviceLabel(r.UserAgent())
	}
	token, expires, err := s.sessions.Create(ctx, u.ID, label)
	if err != nil {
		return api.LoginResult{}, err
	}
	me := toMe(auth.Identity{
		ID: strconv.FormatInt(u.ID, 10), Username: u.Username, DisplayName: u.DisplayName,
		Role: auth.Role(u.Role), MustChangePassword: u.MustChangePassword, Onboarded: u.Onboarded,
	})
	return api.LoginResult{Token: token, ExpiresAt: &expires, User: me, MustChangePassword: u.MustChangePassword}, nil
}

// Login implements POST /v1/auth/login. A wrong password and an unknown
// username get the same answer, and an unknown username still costs one hash,
// so neither the response nor its timing reveals which usernames exist. ctx
// holds the request and req the username and password. It returns the session,
// 400, 401 invalid_credentials, or 429 rate_limited with Retry-After.
func (s *Server) Login(ctx context.Context, req api.LoginRequestObject) (api.LoginResponseObject, error) {
	username := strings.TrimSpace(req.Body.Username)
	password := ""
	if req.Body.Password != nil {
		password = *req.Body.Password
	}
	if username == "" || len(username) > maxLoginUsername || password == "" || len(password) > auth.MaxPasswordLength {
		return api.Login400JSONResponse{BadRequestJSONResponse: api.BadRequestJSONResponse(
			validationError(&store.ValidationError{Field: "username", Issue: "and password are required"}))}, nil
	}
	key := strings.ToLower(username)
	if s.lim != nil {
		locked, wait := s.lim.lockout.Locked(key, s.now())
		if !locked {
			var ok bool
			ok, wait = s.lim.login.Allow(key, s.now())
			locked = !ok
		}
		if locked {
			secs := max(1, int(wait.Seconds()+0.999))
			logAuthFailure(ctx, logging.ReasonRateLimited, http.StatusTooManyRequests)
			return api.Login429JSONResponse{TooManyRequestsJSONResponse: api.TooManyRequestsJSONResponse{
				Body:    newError(api.ErrorErrorCodeRateLimited, "Too many attempts. Try again in a moment."),
				Headers: api.TooManyRequestsResponseHeaders{RetryAfter: &secs},
			}}, nil
		}
	}
	fail := func() {
		if s.lim != nil {
			s.lim.lockout.Fail(key, s.now())
		}
	}
	u, err := store.FindUserByUsername(ctx, s.data, username)
	switch {
	case errors.Is(err, store.ErrNoUser):
		s.hasher.DummyVerify(password)
		fail()
		logAuthFailure(ctx, logging.ReasonInvalidCredentials, http.StatusUnauthorized)
		return api.Login401JSONResponse(invalidCredentials()), nil
	case err != nil:
		return nil, err
	}
	if !s.hasher.Verify(password, u.PasswordHash) {
		fail()
		logAuthFailure(ctx, logging.ReasonInvalidCredentials, http.StatusUnauthorized, "user_id", u.ID)
		return api.Login401JSONResponse(invalidCredentials()), nil
	}
	if s.lim != nil {
		s.lim.lockout.Reset(key)
	}
	res, err := s.loginResult(ctx, u)
	if err != nil {
		return nil, err
	}
	return api.Login200JSONResponse(res), nil
}

// Logout implements POST /v1/auth/logout: it signs out this device only. ctx
// carries the session. It returns 204, or 401 without one.
func (s *Server) Logout(ctx context.Context, _ api.LogoutRequestObject) (api.LogoutResponseObject, error) {
	id, ok := auth.FromContext(ctx)
	if !ok {
		return api.Logout401JSONResponse{UnauthorizedJSONResponse: api.UnauthorizedJSONResponse(
			newError(api.ErrorErrorCodeUnauthenticated, "Missing, expired or invalid token."))}, nil
	}
	if err := s.sessions.Revoke(ctx, id.SessionID); err != nil {
		return nil, err
	}
	return api.Logout204Response{}, nil
}

// ChangePassword implements POST /v1/auth/password: it checks the current
// password, stores the new one, signs the user out on every device (this one
// included), clears must_change_password and returns a fresh session. ctx
// carries the session and req both passwords. It answers 401 for a wrong
// current password and 400 weak_password for a new one that breaks the rules.
func (s *Server) ChangePassword(ctx context.Context, req api.ChangePasswordRequestObject) (api.ChangePasswordResponseObject, error) {
	id, ok := auth.FromContext(ctx)
	if !ok {
		return api.ChangePassword401JSONResponse{UnauthorizedJSONResponse: api.UnauthorizedJSONResponse(
			newError(api.ErrorErrorCodeUnauthenticated, "Missing, expired or invalid token."))}, nil
	}
	cur, next := "", ""
	if req.Body.CurrentPassword != nil {
		cur = *req.Body.CurrentPassword
	}
	if req.Body.NewPassword != nil {
		next = *req.Body.NewPassword
	}
	if cur == "" || len(cur) > auth.MaxPasswordLength {
		return api.ChangePassword400JSONResponse{BadRequestJSONResponse: api.BadRequestJSONResponse(
			validationError(&store.ValidationError{Field: "current_password", Issue: "is required"}))}, nil
	}
	uid, _ := strconv.ParseInt(id.ID, 10, 64)
	u, err := store.FindUserByID(ctx, s.data, uid)
	if err != nil {
		return nil, err
	}
	if !s.hasher.Verify(cur, u.PasswordHash) {
		logAuthFailure(ctx, logging.ReasonInvalidCredentials, http.StatusUnauthorized, "user_id", id.ID)
		return api.ChangePassword401JSONResponse{UnauthorizedJSONResponse: api.UnauthorizedJSONResponse(invalidCredentials())}, nil
	}
	if issue := auth.CheckPasswordRules(next); issue != "" {
		return api.ChangePassword400JSONResponse{BadRequestJSONResponse: api.BadRequestJSONResponse(weakPasswordError("new_password", issue))}, nil
	}
	hash, err := s.hasher.Hash(next)
	if err != nil {
		return nil, err
	}
	if err := store.SetPassword(ctx, s.data, uid, hash, false); err != nil {
		return nil, err
	}
	u.MustChangePassword = false
	res, err := s.loginResult(ctx, u)
	if err != nil {
		return nil, err
	}
	return api.ChangePassword200JSONResponse(res), nil
}
