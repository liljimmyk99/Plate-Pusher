package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// CompleteOnboarding implements POST /v1/onboarding.
func (s *Server) CompleteOnboarding(ctx context.Context, req api.CompleteOnboardingRequestObject) (api.CompleteOnboardingResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	goal := 3
	if req.Body.WeeklyGoal != nil {
		goal = *req.Body.WeeklyGoal
	}
	if err := store.Onboard(ctx, s.data, uid, string(req.Body.Split), goal); err != nil {
		return nil, err
	}
	id, _ := auth.FromContext(ctx)
	id.Onboarded = true
	return api.CompleteOnboarding200JSONResponse(toMe(id)), nil
}
