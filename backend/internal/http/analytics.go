package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// Analytics handlers (use case 11). Everything is read-only.

func (s *Server) GetWeeklyAnalytics(ctx context.Context, req api.GetWeeklyAnalyticsRequestObject) (api.GetWeeklyAnalyticsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	a, err := store.Weekly(ctx, s.data, uid, fmtDate(req.Params.From), fmtDate(req.Params.To))
	if err != nil {
		return nil, err
	}
	out := api.WeeklyAnalytics{Weeks: make([]api.WeekTotals, len(a.Weeks)), Workouts: make([]api.WorkoutVolume, len(a.Workouts))}
	for i, w := range a.Weeks {
		out.Weeks[i] = api.WeekTotals{
			WeekStart: api.Date{Time: mustDate(w.Start)}, WeekEnd: api.Date{Time: mustDate(w.End)},
			Workouts: int(w.Workouts), Sets: int(w.Sets), Reps: int(w.Reps), Volume: w.Volume,
		}
	}
	for i, w := range a.Workouts {
		out.Workouts[i] = api.WorkoutVolume{
			Id: fmtID(w.ID), Date: api.Date{Time: mustDate(w.Date)}, RoutineName: nullableOf(w.RoutineName),
			Sets: int(w.Sets), Reps: int(w.Reps), Volume: w.Volume,
		}
	}
	return api.GetWeeklyAnalytics200JSONResponse(out), nil
}
