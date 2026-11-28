package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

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
