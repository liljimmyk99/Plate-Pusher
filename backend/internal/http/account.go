package http

import (
	"context"
	"log/slog"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/logging"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// UpdateMe implements PATCH /v1/me: it changes the display name. ctx carries
// the signed-in user and req the new name. It returns the user as saved.
func (s *Server) UpdateMe(ctx context.Context, req api.UpdateMeRequestObject) (api.UpdateMeResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	var name string
	if p := nullableValue(req.Body.DisplayName); p != nil {
		name = *p
	}
	id, _ := auth.FromContext(ctx)
	if id.DisplayName, err = store.SetDisplayName(ctx, s.data, uid, name); err != nil {
		return nil, err
	}
	return api.UpdateMe200JSONResponse(toMe(id)), nil
}

// DeleteAllData implements DELETE /v1/me/data: Settings' danger zone. req must
// carry the text the user typed, exactly "DELETE". It returns how much was
// deleted, and logs that it happened.
func (s *Server) DeleteAllData(ctx context.Context, req api.DeleteAllDataRequestObject) (api.DeleteAllDataResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body.Confirm != "DELETE" {
		return nil, &store.ValidationError{Field: "confirm", Issue: "type DELETE to confirm"}
	}
	c, err := store.DeleteAllData(ctx, s.data, uid)
	if err != nil {
		return nil, err
	}
	slog.Info("account action", "event", logging.EventAccountAction, "action", logging.ActionDeleteAllData, "user_id", uid)
	return api.DeleteAllData200JSONResponse{
		Workouts: int(c.Workouts), Routines: int(c.Routines), Exercises: int(c.Exercises),
	}, nil
}
