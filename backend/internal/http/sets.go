package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// entryPath returns the user and the workout and entry ids from the path.
func entryPath(ctx context.Context, workoutID, entryID string) (uid, wid, eid int64, err error) {
	uid, wid, err = userAndID(ctx, workoutID)
	if err != nil {
		return
	}
	eid, err = parseID(entryID)
	return
}

func segmentsFrom(in []api.SegmentInput) []store.Segment {
	out := make([]store.Segment, len(in))
	for i, g := range in {
		out[i] = store.Segment{Weight: g.Weight, Reps: int64p(g.Reps), Seconds: int64p(g.Seconds), ToFailure: g.ToFailure != nil && *g.ToFailure}
	}
	return out
}

func (s *Server) LogSet(ctx context.Context, req api.LogSetRequestObject) (api.LogSetResponseObject, error) {
	uid, wid, eid, err := entryPath(ctx, req.Id, req.EntryId)
	if err != nil {
		return nil, err
	}
	vid, err := parseOptID("variant_id", req.Body.VariantId)
	if err != nil {
		return nil, err
	}
	e, created, err := store.LogSet(ctx, s.data, uid, wid, eid, store.NewSet{
		ClientID: req.Body.ClientId, VariantID: vid, RoundNumber: int64p(req.Body.RoundNumber), Segments: segmentsFrom(req.Body.Segments),
	})
	if err != nil {
		return nil, err
	}
	if !created {
		return api.LogSet200JSONResponse(toEntry(e)), nil
	}
	return api.LogSet201JSONResponse(toEntry(e)), nil
}

func (s *Server) UpdateSet(ctx context.Context, req api.UpdateSetRequestObject) (api.UpdateSetResponseObject, error) {
	uid, wid, eid, err := entryPath(ctx, req.Id, req.EntryId)
	if err != nil {
		return nil, err
	}
	sid, err := parseID(req.SetId)
	if err != nil {
		return nil, err
	}
	e, err := store.UpdateSet(ctx, s.data, uid, wid, eid, sid, segmentsFrom(req.Body.Segments))
	if err != nil {
		return nil, err
	}
	return api.UpdateSet200JSONResponse(toEntry(e)), nil
}

func (s *Server) DeleteSet(ctx context.Context, req api.DeleteSetRequestObject) (api.DeleteSetResponseObject, error) {
	uid, wid, eid, err := entryPath(ctx, req.Id, req.EntryId)
	if err != nil {
		return nil, err
	}
	sid, err := parseID(req.SetId)
	if err != nil {
		return nil, err
	}
	e, err := store.DeleteSet(ctx, s.data, uid, wid, eid, sid)
	if err != nil {
		return nil, err
	}
	return api.DeleteSet200JSONResponse(toEntry(e)), nil
}

func (s *Server) ExpandShorthand(ctx context.Context, req api.ExpandShorthandRequestObject) (api.ExpandShorthandResponseObject, error) {
	uid, wid, eid, err := entryPath(ctx, req.Id, req.EntryId)
	if err != nil {
		return nil, err
	}
	e, created, err := store.ExpandShorthand(ctx, s.data, uid, wid, eid, req.Body.Shorthand, req.Body.ClientId)
	if err != nil {
		return nil, err
	}
	if !created {
		return api.ExpandShorthand200JSONResponse(toEntry(e)), nil
	}
	return api.ExpandShorthand201JSONResponse(toEntry(e)), nil
}
