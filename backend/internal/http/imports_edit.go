package http

import (
	"context"
	"errors"
	"unicode/utf8"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// The review's row routes: edit, skip, restore, revert, and their history.
// Cell contents are never logged.

// Limits matching the spec: an edited cell, and the rows one action names (a
// file has no more).
const (
	maxEditCell  = 500
	maxEditLines = 5000
)

func toHistoryState(h store.HistoryState) api.ImportHistoryState {
	return api.ImportHistoryState{CanUndo: h.CanUndo, CanRedo: h.CanRedo}
}

// rowChanges checks the lengths of the cells sent.
func rowChanges(c api.ImportRowChanges) (store.RowChanges, error) {
	for _, f := range []struct {
		name string
		v    *string
	}{
		{"date", c.Date}, {"routine", c.Routine}, {"name", c.Name},
		{"amount", c.Amount}, {"weight", c.Weight}, {"notes", c.Notes},
	} {
		if f.v != nil && utf8.RuneCountInString(*f.v) > maxEditCell {
			return store.RowChanges{}, &store.ValidationError{Field: f.name, Issue: "is too long"}
		}
	}
	return store.RowChanges{Date: c.Date, Routine: c.Routine, Name: c.Name, Amount: c.Amount, Weight: c.Weight, Notes: c.Notes}, nil
}

func checkLines(lines []int) error {
	if len(lines) > maxEditLines {
		return &store.ValidationError{Field: "lines", Issue: "has too many rows"}
	}
	return nil
}

// UpdateImportRow replaces all of one row's cells: an edit of one row.
func (s *Server) UpdateImportRow(ctx context.Context, req api.UpdateImportRowRequestObject) (api.UpdateImportRowResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if req.Body == nil {
		return nil, &store.ValidationError{Field: "body", Issue: "is required"}
	}
	b := req.Body
	orEmpty := func(p *string) *string {
		if p == nil {
			return new(string)
		}
		return p
	}
	ch, err := rowChanges(api.ImportRowChanges{
		Date: orEmpty(b.Date), Routine: orEmpty(b.Routine), Name: &b.Name,
		Amount: &b.Amount, Weight: &b.Weight, Notes: orEmpty(b.Notes),
	})
	if err != nil {
		return nil, err
	}
	if _, err := store.EditImportRows(ctx, s.data, uid, id, []int{req.Line}, ch); err != nil {
		var ve *store.ValidationError
		if errors.As(err, &ve) && ve.Field == "lines" {
			return nil, store.ErrNotFound // the line is in the path here
		}
		return nil, err
	}
	out, err := s.importReview(ctx, uid, id)
	if err != nil {
		return nil, err
	}
	return api.UpdateImportRow200JSONResponse(out), nil
}

// rowsAction runs an action on an import and returns it with the live review.
func (s *Server) rowsAction(ctx context.Context, rawID string, run func(uid, id int64) (store.EditResult, error)) (api.ImportRowsResult, error) {
	uid, id, err := userAndID(ctx, rawID)
	if err != nil {
		return api.ImportRowsResult{}, err
	}
	res, err := run(uid, id)
	if err != nil {
		return api.ImportRowsResult{}, err
	}
	review, err := s.importReview(ctx, uid, id)
	if err != nil {
		return api.ImportRowsResult{}, err
	}
	return api.ImportRowsResult{
		Review: review, Changed: res.Changed, StillWithProblems: res.StillWithProblems, History: toHistoryState(res.History),
	}, nil
}

var errNoBody = &store.ValidationError{Field: "body", Issue: "is required"}

func (s *Server) EditImportRows(ctx context.Context, req api.EditImportRowsRequestObject) (api.EditImportRowsResponseObject, error) {
	out, err := s.rowsAction(ctx, req.Id, func(uid, id int64) (store.EditResult, error) {
		if req.Body == nil {
			return store.EditResult{}, errNoBody
		}
		if err := checkLines(req.Body.Lines); err != nil {
			return store.EditResult{}, err
		}
		ch, err := rowChanges(req.Body.Changes)
		if err != nil {
			return store.EditResult{}, err
		}
		return store.EditImportRows(ctx, s.data, uid, id, req.Body.Lines, ch)
	})
	if err != nil {
		return nil, err
	}
	return api.EditImportRows200JSONResponse(out), nil
}

func (s *Server) SkipImportRows(ctx context.Context, req api.SkipImportRowsRequestObject) (api.SkipImportRowsResponseObject, error) {
	out, err := s.rowsAction(ctx, req.Id, func(uid, id int64) (store.EditResult, error) {
		if req.Body == nil {
			return store.EditResult{}, errNoBody
		}
		if err := checkLines(req.Body.Lines); err != nil {
			return store.EditResult{}, err
		}
		return store.SkipImportRows(ctx, s.data, uid, id, req.Body.Lines)
	})
	if err != nil {
		return nil, err
	}
	return api.SkipImportRows200JSONResponse(out), nil
}

func (s *Server) RestoreImportRows(ctx context.Context, req api.RestoreImportRowsRequestObject) (api.RestoreImportRowsResponseObject, error) {
	out, err := s.rowsAction(ctx, req.Id, func(uid, id int64) (store.EditResult, error) {
		if req.Body == nil {
			return store.EditResult{}, errNoBody
		}
		if err := checkLines(req.Body.Lines); err != nil {
			return store.EditResult{}, err
		}
		return store.RestoreImportRows(ctx, s.data, uid, id, req.Body.Lines)
	})
	if err != nil {
		return nil, err
	}
	return api.RestoreImportRows200JSONResponse(out), nil
}

func (s *Server) RevertImportRows(ctx context.Context, req api.RevertImportRowsRequestObject) (api.RevertImportRowsResponseObject, error) {
	out, err := s.rowsAction(ctx, req.Id, func(uid, id int64) (store.EditResult, error) {
		if req.Body == nil {
			return store.EditResult{}, errNoBody
		}
		if err := checkLines(req.Body.Lines); err != nil {
			return store.EditResult{}, err
		}
		return store.RevertImportRows(ctx, s.data, uid, id, req.Body.Lines)
	})
	if err != nil {
		return nil, err
	}
	return api.RevertImportRows200JSONResponse(out), nil
}

func (s *Server) ListImportEdits(ctx context.Context, req api.ListImportEditsRequestObject) (api.ListImportEditsResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	h, err := store.ImportEdits(ctx, s.data, uid, id)
	if err != nil {
		return nil, err
	}
	out := api.ImportEditHistory{CanUndo: h.CanUndo, CanRedo: h.CanRedo, Trimmed: h.Trimmed, Items: make([]api.ImportEditStep, len(h.Items))}
	for i, st := range h.Items {
		fields := make([]api.ImportEditStepFields, len(st.Fields))
		for j, f := range st.Fields {
			fields[j] = api.ImportEditStepFields(f)
		}
		out.Items[i] = api.ImportEditStep{
			Id: int(st.ID), Action: api.ImportEditAction(st.Action), Fields: fields,
			RowsChanged: st.RowsChanged, CreatedAt: tsOf(st.CreatedAt), Undone: st.Undone,
		}
	}
	return api.ListImportEdits200JSONResponse(out), nil
}

func (s *Server) UndoImportEdit(ctx context.Context, req api.UndoImportEditRequestObject) (api.UndoImportEditResponseObject, error) {
	out, err := s.rowsAction(ctx, req.Id, func(uid, id int64) (store.EditResult, error) {
		return store.UndoImportEdit(ctx, s.data, uid, id)
	})
	if err != nil {
		return nil, err
	}
	return api.UndoImportEdit200JSONResponse(out), nil
}

func (s *Server) RedoImportEdit(ctx context.Context, req api.RedoImportEditRequestObject) (api.RedoImportEditResponseObject, error) {
	out, err := s.rowsAction(ctx, req.Id, func(uid, id int64) (store.EditResult, error) {
		return store.RedoImportEdit(ctx, s.data, uid, id)
	})
	if err != nil {
		return nil, err
	}
	return api.RedoImportEdit200JSONResponse(out), nil
}
