package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// GetSettings implements GET /v1/settings: it reads the settings kept on the
// server. ctx carries the signed-in user. It returns the weekly goal.
func (s *Server) GetSettings(ctx context.Context, _ api.GetSettingsRequestObject) (api.GetSettingsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	g, err := store.WeeklyGoal(ctx, s.data, uid)
	if err != nil {
		return nil, err
	}
	return api.GetSettings200JSONResponse(api.Settings{WeeklyGoal: g}), nil
}

// UpdateSettings implements PATCH /v1/settings: it changes the weekly workout
// goal. ctx carries the signed-in user and req the request. It returns the new
// settings, or 400 outside 1 to 7.
func (s *Server) UpdateSettings(ctx context.Context, req api.UpdateSettingsRequestObject) (api.UpdateSettingsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	if err := store.SetWeeklyGoal(ctx, s.data, uid, req.Body.WeeklyGoal); err != nil {
		return nil, err
	}
	return api.UpdateSettings200JSONResponse(api.Settings{WeeklyGoal: req.Body.WeeklyGoal}), nil
}

// ListSessions implements GET /v1/sessions: it lists the user's signed-in
// devices. ctx carries the signed-in user. It returns the sessions, most
// recently used first, with this one marked.
func (s *Server) ListSessions(ctx context.Context, _ api.ListSessionsRequestObject) (api.ListSessionsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	id, _ := auth.FromContext(ctx)
	list, err := s.sessions.ListForUser(ctx, uid)
	if err != nil {
		return nil, err
	}
	out := api.SessionList{Items: make([]api.SessionInfo, len(list))}
	for i, si := range list {
		out.Items[i] = api.SessionInfo{
			Id: fmtID(si.ID), DeviceLabel: si.DeviceLabel, CreatedAt: tsOf(si.CreatedAt), LastUsedAt: tsOf(si.LastUsedAt),
			Current: si.ID == id.SessionID,
		}
	}
	return api.ListSessions200JSONResponse(out), nil
}

// RevokeSession implements DELETE /v1/sessions/{id}: it signs out one of the
// user's devices. ctx carries the signed-in user and req the request. It
// returns 204, or 404.
func (s *Server) RevokeSession(ctx context.Context, req api.RevokeSessionRequestObject) (api.RevokeSessionResponseObject, error) {
	uid, sid, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if err := s.sessions.RevokeForUser(ctx, uid, sid); err != nil {
		return nil, err
	}
	return api.RevokeSession204Response{}, nil
}

// RevokeOtherSessions implements POST /v1/sessions/revoke-others: it signs out
// every device but this one. ctx carries the signed-in user. It returns 204.
func (s *Server) RevokeOtherSessions(ctx context.Context, _ api.RevokeOtherSessionsRequestObject) (api.RevokeOtherSessionsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	id, _ := auth.FromContext(ctx)
	if err := s.sessions.RevokeOthers(ctx, uid, id.SessionID); err != nil {
		return nil, err
	}
	return api.RevokeOtherSessions204Response{}, nil
}
