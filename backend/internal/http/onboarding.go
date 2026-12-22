package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// CompleteOnboarding implements POST /v1/onboarding: it creates the chosen
// split's routine groups and sets the weekly goal (3 when left out). ctx
// carries the signed-in user and req the request. It returns the user, now
// onboarded, 400, or 409 already_onboarded.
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
