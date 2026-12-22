package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// entryTarget returns what the request's variantID, supersetID and scheme
// (each optional) name, as the store's target, or a 400 for a malformed id.
func entryTarget(variantID, supersetID *string, scheme *api.VariantScheme) (store.EntryTarget, error) {
	var t store.EntryTarget
	var err error
	if t.VariantID, err = parseOptID("variant_id", variantID); err != nil {
		return t, err
	}
	if t.SupersetID, err = parseOptID("superset_id", supersetID); err != nil {
		return t, err
	}
	if scheme != nil {
		spec, err := variantSpecFrom(*scheme)
		if err != nil {
			return t, err
		}
		t.Spec = &spec
	}
	return t, nil
}

// AddWorkoutEntry implements POST /v1/workouts/{id}/entries: it adds a variant
// or superset to a workout in progress. ctx carries the signed-in user and req
// the request. It returns the updated workout (201), 404, or 409
// workout_finished.
func (s *Server) AddWorkoutEntry(ctx context.Context, req api.AddWorkoutEntryRequestObject) (api.AddWorkoutEntryResponseObject, error) {
	uid, wid, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	t, err := entryTarget(req.Body.VariantId, req.Body.SupersetId, req.Body.Scheme)
	if err != nil {
		return nil, err
	}
	w, err := store.AddEntry(ctx, s.data, uid, wid, t)
	if err != nil {
		return nil, err
	}
	return api.AddWorkoutEntry201JSONResponse(toWorkout(w)), nil
}

// ReorderWorkoutEntries implements PUT /v1/workouts/{id}/entries/order: it
// puts a workout's entries in a new order. ctx carries the signed-in user and
// req the request. It returns the updated workout, 400 for an incomplete list,
// or 404.
func (s *Server) ReorderWorkoutEntries(ctx context.Context, req api.ReorderWorkoutEntriesRequestObject) (api.ReorderWorkoutEntriesResponseObject, error) {
	uid, wid, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	ids, err := parseIDs("ids", req.Body.Ids)
	if err != nil {
		return nil, err
	}
	w, err := store.ReorderEntries(ctx, s.data, uid, wid, ids)
	if err != nil {
		return nil, err
	}
	return api.ReorderWorkoutEntries200JSONResponse(toWorkout(w)), nil
}

// UpdateWorkoutEntry implements PATCH /v1/workouts/{id}/entries/{entry_id}: it
// sets or clears an entry's note. ctx carries the signed-in user and req the
// request. It returns the updated entry, or 404.
func (s *Server) UpdateWorkoutEntry(ctx context.Context, req api.UpdateWorkoutEntryRequestObject) (api.UpdateWorkoutEntryResponseObject, error) {
	uid, wid, eid, err := entryPath(ctx, req.Id, req.EntryId)
	if err != nil {
		return nil, err
	}
	var notes *string
	if v, err := req.Body.Notes.Get(); err == nil {
		notes = &v
	}
	e, err := store.UpdateEntryNotes(ctx, s.data, uid, wid, eid, notes)
	if err != nil {
		return nil, err
	}
	return api.UpdateWorkoutEntry200JSONResponse(toEntry(e)), nil
}

// DeleteWorkoutEntry implements DELETE /v1/workouts/{id}/entries/{entry_id}:
// it removes an entry added during the workout. ctx carries the signed-in user
// and req the request. It returns the updated workout, 404, or 409
// entry_planned or entry_has_sets.
func (s *Server) DeleteWorkoutEntry(ctx context.Context, req api.DeleteWorkoutEntryRequestObject) (api.DeleteWorkoutEntryResponseObject, error) {
	uid, wid, eid, err := entryPath(ctx, req.Id, req.EntryId)
	if err != nil {
		return nil, err
	}
	w, err := store.DeleteEntry(ctx, s.data, uid, wid, eid)
	if err != nil {
		return nil, err
	}
	return api.DeleteWorkoutEntry200JSONResponse(toWorkout(w)), nil
}

// SkipWorkoutEntry implements POST /v1/workouts/{id}/entries/{entry_id}/skip:
// it skips an entry without sets. ctx carries the signed-in user and req the
// request. It returns the updated entry, 404, or 409 entry_has_sets.
func (s *Server) SkipWorkoutEntry(ctx context.Context, req api.SkipWorkoutEntryRequestObject) (api.SkipWorkoutEntryResponseObject, error) {
	uid, wid, eid, err := entryPath(ctx, req.Id, req.EntryId)
	if err != nil {
		return nil, err
	}
	e, err := store.SkipEntry(ctx, s.data, uid, wid, eid)
	if err != nil {
		return nil, err
	}
	return api.SkipWorkoutEntry200JSONResponse(toEntry(e)), nil
}

// UnskipWorkoutEntry implements POST
// /v1/workouts/{id}/entries/{entry_id}/unskip: it puts a skipped entry back.
// ctx carries the signed-in user and req the request. It returns the updated
// entry, or 404.
func (s *Server) UnskipWorkoutEntry(ctx context.Context, req api.UnskipWorkoutEntryRequestObject) (api.UnskipWorkoutEntryResponseObject, error) {
	uid, wid, eid, err := entryPath(ctx, req.Id, req.EntryId)
	if err != nil {
		return nil, err
	}
	e, err := store.UnskipEntry(ctx, s.data, uid, wid, eid)
	if err != nil {
		return nil, err
	}
	return api.UnskipWorkoutEntry200JSONResponse(toEntry(e)), nil
}

// SwapWorkoutEntry implements POST /v1/workouts/{id}/entries/{entry_id}/swap:
// it swaps an entry's exercise for another. ctx carries the signed-in user and
// req the request. It returns the updated entry, 404, or 409 entry_has_sets.
func (s *Server) SwapWorkoutEntry(ctx context.Context, req api.SwapWorkoutEntryRequestObject) (api.SwapWorkoutEntryResponseObject, error) {
	uid, wid, eid, err := entryPath(ctx, req.Id, req.EntryId)
	if err != nil {
		return nil, err
	}
	t, err := entryTarget(req.Body.VariantId, nil, req.Body.Scheme)
	if err != nil {
		return nil, err
	}
	e, err := store.SwapEntry(ctx, s.data, uid, wid, eid, t)
	if err != nil {
		return nil, err
	}
	return api.SwapWorkoutEntry200JSONResponse(toEntry(e)), nil
}
