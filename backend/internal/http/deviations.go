package http

import (
	"context"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// entryTarget turns request ids and an optional scheme into a store target.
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
