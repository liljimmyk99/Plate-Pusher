package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// entryPath returns the user from ctx and the row ids of workoutID and
// entryID, both from the path. It returns a 401 error without a user and
// store.ErrNotFound for a malformed id.
func entryPath(ctx context.Context, workoutID, entryID string) (uid, wid, eid int64, err error) {
	uid, wid, err = userAndID(ctx, workoutID)
	if err != nil {
		return
	}
	eid, err = parseID(entryID)
	return
}

// segmentsFrom returns in, the segments of a request, as the store's.
func segmentsFrom(in []api.SegmentInput) []store.Segment {
	out := make([]store.Segment, len(in))
	for i, g := range in {
		out[i] = store.Segment{Weight: g.Weight, Reps: int64p(g.Reps), Seconds: int64p(g.Seconds), ToFailure: g.ToFailure != nil && *g.ToFailure}
	}
	return out
}

// LogSet implements POST /v1/workouts/{id}/entries/{entry_id}/sets: it logs
// one set. A client id already used on the entry saves nothing. ctx carries
// the signed-in user and req the request. It returns the updated entry, 201
// when the set is new and 200 for a repeat, 400, 404, or 409 entry_skipped or
// set_exists.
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

// UpdateSet implements PATCH
// /v1/workouts/{id}/entries/{entry_id}/sets/{set_id}: it replaces a set's
// segments. ctx carries the signed-in user and req the request. It returns the
// updated entry, 400, or 404.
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

// DeleteSet implements DELETE
// /v1/workouts/{id}/entries/{entry_id}/sets/{set_id}: it deletes a set. ctx
// carries the signed-in user and req the request. It returns the updated
// entry, or 404.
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

// ExpandShorthand implements POST
// /v1/workouts/{id}/entries/{entry_id}/sets/expand: it logs the sets a
// shorthand like "3x10 @135" stands for. ctx carries the signed-in user and
// req the request. It returns the updated entry, 201 when sets were added and
// 200 for a repeat, 400 invalid_shorthand, 404, or 409 entry_skipped.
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
