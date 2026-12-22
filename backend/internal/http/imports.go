package http

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"time"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/imports"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// maxUpload caps an import upload (POST /v1/imports); every other body is
// capped at maxBody.
const maxUpload int64 = 5 << 20

// errInvalidFile returns a 400 invalid_import_file whose message is msg.
func errInvalidFile(msg string) error {
	return &store.RuleError{Status: 400, Code: "invalid_import_file", Message: msg}
}

// toImportSummary returns the import s as the API sends it.
func toImportSummary(s store.ImportSummary) api.ImportSummary {
	return api.ImportSummary{
		Id: fmtID(s.ID), FileName: s.FileName, Format: api.ImportFormat(s.Format), Status: api.ImportStatus(s.Status),
		CreatedAt: tsOf(s.CreatedAt), Workouts: int(s.Workouts), Entries: int(s.Entries), Sets: int(s.Sets),
		ProblemRows: int(s.ProblemRows), ExercisesCreated: int(s.ExercisesCreated), AliasesCreated: int(s.AliasesCreated),
		RoutinesCreated: int(s.RoutinesCreated), SkippedRows: int(s.SkippedRows),
	}
}

// toImportMember returns m, one exercise of a parsed row, as the API sends it.
func toImportMember(m imports.Member) api.ImportMember {
	// A bare "3xF" leaves tracking to the matched exercise; review shows reps.
	if m.Tracking == "" {
		m.Tracking = imports.TrackingWeightReps
	}
	out := api.ImportMember{
		Name: m.Name, Notes: nonNil(m.Notes), Tracking: api.Tracking(m.Tracking), Style: api.Style(m.Style),
		Bodyweight: m.Bodyweight, Assisted: m.Assisted, BlankWeight: m.BlankWeight, Sets: make([]api.ImportSet, len(m.Sets)),
	}
	for i, set := range m.Sets {
		segs := make([]api.ImportSegment, len(set.Segments))
		for j, g := range set.Segments {
			segs[j] = api.ImportSegment{Weight: g.Weight, Reps: nullable.NewNullNullable[int](), Seconds: nullable.NewNullNullable[int]()}
			segs[j].ToFailure = g.ToFailure
			switch {
			case m.Tracking == imports.TrackingDuration:
				if !g.ToFailure || g.Seconds > 0 {
					segs[j].Seconds.Set(int(g.Seconds))
				}
			case !g.ToFailure || g.Reps > 0:
				segs[j].Reps.Set(int(g.Reps))
			}
		}
		out.Sets[i] = api.ImportSet{Segments: segs}
	}
	return out
}

// nonNil returns s, or an empty list when it is nil, so it is sent as [] and
// not null.
func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

// toImportRow returns the parsed row p as the API sends it.
func toImportRow(p imports.Parsed) api.ImportRow {
	out := api.ImportRow{
		Line: p.Row.Line, Raw: p.Row.Raw, Edited: p.Edited, Status: api.ImportRowStatus("ok"), Problem: nullable.NewNullNullable[string](),
		Cells: api.ImportRowCells{
			Date: p.Row.Date, Routine: p.Row.Routine, Name: p.Row.Name,
			Amount: p.Row.Amount, Weight: p.Row.Weight, Notes: p.Row.Notes,
		},
		Date: nullable.NewNullNullable[api.Date](), Routine: nullable.NewNullNullable[string](),
		Notes: nonNil(p.Notes), Members: make([]api.ImportMember, len(p.Members)),
	}
	if p.Problem != "" {
		out.Status = "problem"
		out.Problem.Set(p.Problem)
	}
	if p.Skipped {
		out.Status = "skipped"
	}
	if p.Date != "" {
		if t, err := time.Parse("2006-01-02", p.Date); err == nil {
			out.Date.Set(api.Date{Time: t})
		}
	}
	if p.Routine != "" {
		out.Routine.Set(p.Routine)
	}
	for i, m := range p.Members {
		out.Members[i] = toImportMember(m)
	}
	return out
}

// toImportVariation returns the variation v as an import review sends it.
func toImportVariation(v store.Variation) api.ImportVariation {
	return api.ImportVariation{Id: fmtID(v.ID), Name: nullableOf(v.Name), DisplayName: v.DisplayName, ExerciseName: v.ExerciseName,
		ShownVariationName: nullableOf(v.ShownName), Archived: v.Archived, Tracking: api.Tracking(v.Tracking), Load: api.Load(v.Load)}
}

// toImportExercise returns the matched exercise e as an import review sends
// it.
func toImportExercise(e store.ImportExercise) api.ImportExercise {
	vs := make([]api.ImportVariation, len(e.Variations))
	for i, v := range e.Variations {
		vs[i] = toImportVariation(v)
	}
	out := api.ImportExercise{Id: fmtID(e.ID), Name: e.Name, Archived: e.Archived, Variations: vs, Variation: nullable.NewNullNullable[api.ImportVariation]()}
	if e.Variation != nil {
		out.Variation.Set(toImportVariation(*e.Variation))
	}
	return out
}

// toImportName returns n, a name and how it matched, as an import review sends
// it.
func toImportName(n store.ImportName) api.ImportName {
	out := api.ImportName{
		Name: n.Name, Kind: api.ImportMatchKind(n.Kind), Rows: n.Rows, Exercise: nullable.NewNullNullable[api.ImportExercise](),
		Similar: make([]api.ImportExercise, len(n.Similar)), Tracking: api.Tracking(n.Tracking), Load: api.Load(n.Load),
		Warnings: make([]api.ImportWarning, len(n.Warnings)),
	}
	if n.Exercise != nil {
		out.Exercise.Set(toImportExercise(*n.Exercise))
	}
	for i, s := range n.Similar {
		out.Similar[i] = toImportExercise(s)
	}
	for i, w := range n.Warnings {
		out.Warnings[i] = api.ImportWarning(w)
	}
	return out
}

// importReview returns the import id of the user uid with its rows and
// history, and while it is in review its names matched against the library as
// it is now. ctx cancels the queries. It returns store.ErrNotFound for an
// unknown import.
func (s *Server) importReview(ctx context.Context, uid, id int64) (api.ImportReview, error) {
	rec, err := store.GetImport(ctx, s.data, uid, id)
	if err != nil {
		return api.ImportReview{}, err
	}
	out := api.ImportReview{
		Import: toImportSummary(rec.ImportSummary), NeedsDate: !rec.HasDates,
		Rows: make([]api.ImportRow, len(rec.Rows)), Names: []api.ImportName{},
	}
	for i, p := range rec.Rows {
		out.Rows[i] = toImportRow(p)
	}
	h, err := store.ImportHistoryState(ctx, s.data, uid, id)
	if err != nil {
		return api.ImportReview{}, err
	}
	out.History = toHistoryState(h)
	if rec.Status == store.ImportReview && !rec.HasDates {
		if rec.DateHint != "" {
			out.DateHint = &rec.DateHint
		}
		if rec.RoutineHint != "" {
			out.RoutineHint = &rec.RoutineHint
		}
	}
	if rec.Status == store.ImportReview {
		names, err := store.ImportNames(ctx, s.data, uid, rec.Rows)
		if err != nil {
			return api.ImportReview{}, err
		}
		for _, n := range names {
			out.Names = append(out.Names, toImportName(n))
		}
	}
	return out, nil
}

// DownloadImportTemplate implements GET /v1/imports/template: it makes the
// spreadsheet template. It returns the .xlsx download.
func (s *Server) DownloadImportTemplate(_ context.Context, _ api.DownloadImportTemplateRequestObject) (api.DownloadImportTemplateResponseObject, error) {
	data, err := imports.Template()
	if err != nil {
		return nil, err
	}
	cd := `attachment; filename="plate-pusher-import-template.xlsx"`
	return api.DownloadImportTemplate200ApplicationvndOpenxmlformatsOfficedocumentSpreadsheetmlSheetResponse{
		Body: bytes.NewReader(data), ContentLength: int64(len(data)),
		Headers: api.DownloadImportTemplate200ResponseHeaders{ContentDisposition: &cd},
	}, nil
}

// ListImports implements GET /v1/imports: it lists the user's imports. ctx
// carries the signed-in user. It returns the imports, newest first, without
// rows.
func (s *Server) ListImports(ctx context.Context, _ api.ListImportsRequestObject) (api.ListImportsResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	list, err := store.ListImports(ctx, s.data, uid)
	if err != nil {
		return nil, err
	}
	out := api.ImportList{Items: make([]api.ImportSummary, len(list))}
	for i, it := range list {
		out.Items[i] = toImportSummary(it)
	}
	return api.ListImports200JSONResponse(out), nil
}

// UploadImport implements POST /v1/imports: it reads an uploaded file or
// pasted text and stores it for review. Nothing is written to the log. ctx
// carries the signed-in user and req the request. It returns the review (201),
// 400 invalid_import_file, or 400 unsupported_format.
func (s *Server) UploadImport(ctx context.Context, req api.UploadImportRequestObject) (api.UploadImportResponseObject, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return nil, err
	}
	var name string
	var data []byte
	var text *string
	var haveFile bool
	for {
		part, err := req.Body.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			if isTooLarge(err) {
				return nil, err
			}
			return nil, &store.ValidationError{Field: "file", Issue: "is not a readable upload"}
		}
		field := part.FormName()
		if (field != "file" && field != "text") || (field == "file" && haveFile) || (field == "text" && text != nil) {
			part.Close()
			continue
		}
		body, err := io.ReadAll(part)
		part.Close()
		if err != nil {
			if isTooLarge(err) {
				return nil, err
			}
			return nil, &store.ValidationError{Field: field, Issue: "is not a readable upload"}
		}
		if field == "file" {
			name, data, haveFile = part.FileName(), body, true
		} else {
			t := string(body)
			text = &t
		}
	}
	var tbl imports.Table
	switch {
	case haveFile && text != nil:
		return nil, &store.ValidationError{Field: "text", Issue: "can't be sent with a file"}
	case text != nil:
		// Pasted text: read as a Notes or Markdown table; never logged.
		name = "Pasted text"
		tbl, err = imports.ReadPasted(*text)
		if errors.Is(err, imports.ErrEmptyText) {
			return nil, &store.ValidationError{Field: "text", Issue: "is empty"}
		}
		if errors.Is(err, imports.ErrNoColumns) {
			return nil, errInvalidFile("The text needs a header line with Name, Amount and Weight.")
		}
	case !haveFile:
		return nil, &store.ValidationError{Field: "file", Issue: "is required"}
	default:
		format, ok := imports.FormatFor(name)
		if !ok {
			return nil, &store.RuleError{Status: 400, Code: "unsupported_format", Message: "Upload a .md, .xlsx or .csv file."}
		}
		tbl, err = imports.Read(format, data)
	}
	switch {
	case errors.Is(err, imports.ErrNoColumns):
		return nil, errInvalidFile("The file needs Name, Amount and Weight columns.")
	case errors.Is(err, imports.ErrTooManyRows):
		return nil, errInvalidFile("The file has more than 5,000 rows.")
	case err != nil:
		return nil, errInvalidFile("The file couldn't be read.")
	}
	if len(tbl.Rows) == 0 {
		return nil, errInvalidFile("The file has no rows.")
	}
	rec, err := store.CreateImport(ctx, s.data, uid, strings.TrimSpace(name), tbl)
	if err != nil {
		return nil, err
	}
	out, err := s.importReview(ctx, uid, rec.ID)
	if err != nil {
		return nil, err
	}
	return api.UploadImport201JSONResponse(out), nil
}

// GetImport implements GET /v1/imports/{id}: it reads an import and its
// review. ctx carries the signed-in user and req the request. It returns the
// review, or 404.
func (s *Server) GetImport(ctx context.Context, req api.GetImportRequestObject) (api.GetImportResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	out, err := s.importReview(ctx, uid, id)
	if err != nil {
		return nil, err
	}
	return api.GetImport200JSONResponse(out), nil
}

// DeleteImport implements DELETE /v1/imports/{id}: it cancels an import that
// wasn't imported, or removes an undone one from the list. ctx carries the
// signed-in user and req the request. It returns 204, 404, or 409
// import_committed.
func (s *Server) DeleteImport(ctx context.Context, req api.DeleteImportRequestObject) (api.DeleteImportResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if err := store.DeleteImport(ctx, s.data, uid, id); err != nil {
		return nil, err
	}
	return api.DeleteImport204Response{}, nil
}

// CommitImport implements POST /v1/imports/{id}/commit: it imports the
// reviewed rows with the review's answers. ctx carries the signed-in user and
// req the request. It returns the import with its counts, 404, or 409
// import_not_in_review or import_decisions_pending.
func (s *Server) CommitImport(ctx context.Context, req api.CommitImportRequestObject) (api.CommitImportResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	c := store.ImportCommit{}
	if req.Body.Date != nil {
		c.Date = req.Body.Date.Format("2006-01-02")
	}
	if req.Body.Routine != nil {
		c.Routine = *req.Body.Routine
	}
	if sr := req.Body.SaveRoutine; sr != nil {
		save := &store.SaveRoutine{Name: sr.Name}
		if save.GroupID, err = parseOptID("save_routine.group_id", sr.GroupId); err != nil {
			return nil, err
		}
		if sr.FromDate != nil {
			save.FromDate = sr.FromDate.Format("2006-01-02")
		}
		if sr.FromRoutine != nil {
			save.FromRoutine = *sr.FromRoutine
		}
		c.SaveRoutine = save
	}
	if c.Resolutions, err = toResolutions(req.Body.Resolutions); err != nil {
		return nil, err
	}
	sum, err := store.CommitImport(ctx, s.data, uid, id, c)
	if err != nil {
		return nil, err
	}
	return api.CommitImport200JSONResponse(toImportSummary(sum)), nil
}

// toResolutions returns the import (or share import) answers in the request as
// the store's, or a 400 for a malformed id.
func toResolutions(in []api.ImportResolution) ([]store.ImportResolution, error) {
	var out []store.ImportResolution
	for _, r := range in {
		res := store.ImportResolution{Name: r.Name, Action: string(r.Action)}
		var err error
		if res.ExerciseID, err = parseOptID("resolutions", r.ExerciseId); err != nil {
			return nil, err
		}
		if r.MuscleGroupIds != nil {
			if res.MuscleGroupIDs, err = parseIDs("resolutions", *r.MuscleGroupIds); err != nil {
				return nil, err
			}
		}
		if res.VariationID, err = parseOptID("resolutions", r.VariationId); err != nil {
			return nil, err
		}
		if r.VariationName != nil {
			res.VariationName = *r.VariationName
		}
		if r.ExistingVariationName != nil {
			res.ExistingVariationName = *r.ExistingVariationName
		}
		out = append(out, res)
	}
	return out, nil
}

// UndoImport implements POST /v1/imports/{id}/undo: it undoes an import,
// keeping the exercises it created when asked to. ctx carries the signed-in
// user and req the request. It returns the undone import, 404, or 409
// import_not_undoable.
func (s *Server) UndoImport(ctx context.Context, req api.UndoImportRequestObject) (api.UndoImportResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	keep := req.Body != nil && req.Body.KeepExercises != nil && *req.Body.KeepExercises
	sum, err := store.UndoImport(ctx, s.data, uid, id, keep)
	if err != nil {
		return nil, err
	}
	return api.UndoImport200JSONResponse(toImportSummary(sum)), nil
}

// GetImportUndoPreview implements GET /v1/imports/{id}/undo-preview: it says
// what undoing an import would remove. ctx carries the signed-in user and req
// the request. It returns the counts and names, 404, or 409
// import_not_undoable.
func (s *Server) GetImportUndoPreview(ctx context.Context, req api.GetImportUndoPreviewRequestObject) (api.GetImportUndoPreviewResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	pv, err := store.PreviewUndo(ctx, s.data, uid, id)
	if err != nil {
		return nil, err
	}
	return api.GetImportUndoPreview200JSONResponse(api.ImportUndoPreview{
		Workouts: int(pv.Workouts), Entries: int(pv.Entries), Sets: int(pv.Sets),
		Routines: nonNil(pv.Routines), Exercises: nonNil(pv.Exercises), Variations: nonNil(pv.Variations), Variants: nonNil(pv.Variants),
		Supersets: nonNil(pv.Supersets), Aliases: nonNil(pv.Aliases),
	}), nil
}
