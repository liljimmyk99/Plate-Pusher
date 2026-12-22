package http

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/backup"
	"github.com/liljimmyk99/plate-pusher/backend/internal/logging"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// The admin routes are under /v1/admin/, which the auth middleware already
// restricts to admins (403 admin_required). Handlers never see a member.

// toAdminUser returns the account r as the API sends it.
func toAdminUser(r store.AdminUserRow) api.AdminUser {
	out := api.AdminUser{
		Id: fmtID(r.ID), Username: r.Username, DisplayName: nullableOf(r.DisplayName), Role: api.AdminUserRole(r.Role),
		MustChangePassword: r.MustChangePassword, CreatedAt: tsOf(r.CreatedAt),
	}
	out.LastActive = nullableOf[api.Timestamp](nil)
	if r.LastActive != nil {
		out.LastActive = nullableOf(tsOf(*r.LastActive))
	}
	return out
}

// logAdminAction records who did what to which account (ids only: never a
// username, password or anything about the account's data). ctx carries the
// admin, action is a logging.Action* name and targetID is the account (0 when
// the action has none).
func logAdminAction(ctx context.Context, action string, targetID int64) {
	actor, _ := userID(ctx)
	slog.Info("admin action", "event", logging.EventAdminAction, "action", action, "user_id", actor, "target_id", targetID)
}

// ListAdminUsers implements GET /v1/admin/users: it lists every account. ctx
// carries the signed-in user. It returns the accounts, oldest first.
func (s *Server) ListAdminUsers(ctx context.Context, _ api.ListAdminUsersRequestObject) (api.ListAdminUsersResponseObject, error) {
	rows, err := store.ListUsers(ctx, s.data)
	if err != nil {
		return nil, err
	}
	out := api.AdminUserList{Items: make([]api.AdminUser, len(rows))}
	for i, r := range rows {
		out.Items[i] = toAdminUser(r)
	}
	return api.ListAdminUsers200JSONResponse(out), nil
}

// weakPassword returns the 400 for an initial or reset password that breaks
// the rules; issue says how.
func weakPassword(issue string) api.Error { return weakPasswordError("password", issue) }

// CreateAdminUser implements POST /v1/admin/users: it adds an account with an
// initial password, which must be changed at first sign-in unless the request
// says otherwise. ctx carries the signed-in user and req the request. It
// returns the new account (201), 400 weak_password, or 409 username_taken.
func (s *Server) CreateAdminUser(ctx context.Context, req api.CreateAdminUserRequestObject) (api.CreateAdminUserResponseObject, error) {
	b := req.Body
	username := strings.TrimSpace(b.Username)
	if username == "" || len([]rune(username)) > 64 {
		return nil, &store.ValidationError{Field: "username", Issue: "must be 1 to 64 characters"}
	}
	role := store.RoleMember
	if b.Role != nil {
		role = string(*b.Role)
	}
	if role != store.RoleAdmin && role != store.RoleMember {
		return nil, &store.ValidationError{Field: "role", Issue: "must be admin or member"}
	}
	display := ""
	if b.DisplayName != nil {
		display = strings.TrimSpace(*b.DisplayName)
		if len([]rune(display)) > 80 {
			return nil, &store.ValidationError{Field: "display_name", Issue: "is at most 80 characters"}
		}
	}
	if issue := auth.CheckPasswordRules(b.Password); issue != "" {
		return api.CreateAdminUser400JSONResponse{BadRequestJSONResponse: api.BadRequestJSONResponse(weakPassword(issue))}, nil
	}
	must := b.MustChangePassword == nil || *b.MustChangePassword
	hash, err := s.hasher.Hash(b.Password)
	if err != nil {
		return nil, err
	}
	id, err := store.AddUser(ctx, s.data, store.NewUser{Username: username, PasswordHash: hash, MustChangePassword: must, DisplayName: display, Role: role})
	if errors.Is(err, store.ErrUserExists) {
		return nil, &store.RuleError{Status: http.StatusConflict, Code: "username_taken", Message: "That username is already taken.", Field: "username", Issue: "is already taken"}
	}
	if err != nil {
		return nil, err
	}
	logAdminAction(ctx, logging.ActionUserAdded, id)
	row, err := store.GetUserRow(ctx, s.data, id)
	if err != nil {
		return nil, err
	}
	return api.CreateAdminUser201JSONResponse(toAdminUser(row)), nil
}

// ResetAdminUserPassword implements POST /v1/admin/users/{id}/password: it
// sets an account's password and signs it out everywhere. The new password
// must be changed at next sign-in unless the request says otherwise. ctx
// carries the signed-in user and req the request. It returns 204, 400
// weak_password, or 404 for an unknown account.
func (s *Server) ResetAdminUserPassword(ctx context.Context, req api.ResetAdminUserPasswordRequestObject) (api.ResetAdminUserPasswordResponseObject, error) {
	id, err := parseID(req.Id)
	if err != nil {
		return nil, err
	}
	if issue := auth.CheckPasswordRules(req.Body.Password); issue != "" {
		return api.ResetAdminUserPassword400JSONResponse{BadRequestJSONResponse: api.BadRequestJSONResponse(weakPassword(issue))}, nil
	}
	if _, err := store.FindUserByID(ctx, s.data, id); err != nil {
		if errors.Is(err, store.ErrNoUser) {
			return nil, store.ErrNotFound
		}
		return nil, err
	}
	must := req.Body.MustChangePassword == nil || *req.Body.MustChangePassword
	hash, err := s.hasher.Hash(req.Body.Password)
	if err != nil {
		return nil, err
	}
	if err := store.SetPassword(ctx, s.data, id, hash, must); err != nil {
		if errors.Is(err, store.ErrNoUser) {
			return nil, store.ErrNotFound
		}
		return nil, err
	}
	logAdminAction(ctx, logging.ActionPasswordReset, id)
	return api.ResetAdminUserPassword204Response{}, nil
}

// GetAdminStatus implements GET /v1/admin/status: it reads the server's
// version, uptime, database size and last backup. Values come from the running
// server, never cached. ctx carries the signed-in user. It returns the status.
func (s *Server) GetAdminStatus(ctx context.Context, _ api.GetAdminStatusRequestObject) (api.GetAdminStatusResponseObject, error) {
	size, err := store.DatabaseSize(ctx, s.data)
	if err != nil {
		return nil, err
	}
	up := max(int(s.now().Sub(s.start).Seconds()), 0)
	started := s.start.UTC()
	var last *api.AdminBackup
	if s.backups.Enabled() {
		snap, err := backup.Latest(s.backups.Settings().Dir)
		if err != nil {
			return nil, err
		}
		if snap != nil {
			at := snap.At
			last = &api.AdminBackup{At: &at, SizeBytes: int(snap.Size)}
		}
	}
	return api.GetAdminStatus200JSONResponse(api.AdminStatus{
		Version:           s.version,
		StartedAt:         &started,
		UptimeSeconds:     up,
		DatabaseSizeBytes: int(size),
		BackupsEnabled:    s.backups.Enabled(),
		LastBackup:        nullableOf(last),
	}), nil
}
