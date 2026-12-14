package http

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/imports"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// maxUpload caps an import upload (POST /v1/imports); every other body is
// capped at maxBody.
const maxUpload int64 = 5 << 20

func errInvalidFile(msg string) error {
	return &store.RuleError{Status: 400, Code: "invalid_import_file", Message: msg}
}

func toImportSummary(s store.ImportSummary) api.ImportSummary {
	return api.ImportSummary{
		Id: fmtID(s.ID), FileName: s.FileName, Format: api.ImportFormat(s.Format), Status: api.ImportStatus(s.Status),
		CreatedAt: tsOf(s.CreatedAt), Workouts: int(s.Workouts), Entries: int(s.Entries), Sets: int(s.Sets),
		ProblemRows: int(s.ProblemRows), ExercisesCreated: int(s.ExercisesCreated), AliasesCreated: int(s.AliasesCreated),
		RoutinesCreated: int(s.RoutinesCreated),
	}
}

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

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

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

func toImportExercise(e store.ImportExercise) api.ImportExercise {
	vs := make([]api.ImportVariation, len(e.Variations))
	for i, v := range e.Variations {
		vs[i] = api.ImportVariation{Id: fmtID(v.ID), Name: v.Name, Archived: v.Archived}
	}
	return api.ImportExercise{
		Id: fmtID(e.ID), Name: e.Name, Archived: e.Archived, Tracking: api.Tracking(e.Tracking), Load: api.Load(e.Load), Variations: vs,
	}
}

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

// maxEditCell matches the spec's maxLength for an edited cell.
const maxEditCell = 500

func (s *Server) UpdateImportRow(ctx context.Context, req api.UpdateImportRowRequestObject) (api.UpdateImportRowResponseObject, error) {
	uid, id, err := userAndID(ctx, req.Id)
	if err != nil {
		return nil, err
	}
	if req.Body == nil {
		return nil, &store.ValidationError{Field: "body", Issue: "is required"}
	}
	if req.Line < 1 {
		return nil, store.ErrNotFound
	}
	b := req.Body
	opt := func(p *string) string {
		if p == nil {
			return ""
		}
		return *p
	}
	row := imports.Row{
		Date: opt(b.Date), Routine: opt(b.Routine), Name: b.Name,
		Amount: b.Amount, Weight: b.Weight, Notes: opt(b.Notes),
	}
	for field, v := range map[string]string{
		"date": row.Date, "routine": row.Routine, "name": row.Name, "amount": row.Amount, "weight": row.Weight, "notes": row.Notes,
	} {
		if utf8.RuneCountInString(v) > maxEditCell {
			return nil, &store.ValidationError{Field: field, Issue: "is too long"}
		}
	}
	if err := store.UpdateImportRow(ctx, s.data, uid, id, req.Line, row); err != nil {
		return nil, err
	}
	out, err := s.importReview(ctx, uid, id)
	if err != nil {
		return nil, err
	}
	return api.UpdateImportRow200JSONResponse(out), nil
}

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
	for _, r := range req.Body.Resolutions {
		res := store.ImportResolution{Name: r.Name, Action: string(r.Action)}
		if res.ExerciseID, err = parseOptID("resolutions", r.ExerciseId); err != nil {
			return nil, err
		}
		if res.MuscleGroupID, err = parseOptID("resolutions", r.MuscleGroupId); err != nil {
			return nil, err
		}
		if res.VariationID, err = parseOptID("resolutions", r.VariationId); err != nil {
			return nil, err
		}
		if r.VariationName != nil {
			res.VariationName = *r.VariationName
		}
		c.Resolutions = append(c.Resolutions, res)
	}
	sum, err := store.CommitImport(ctx, s.data, uid, id, c)
	if err != nil {
		return nil, err
	}
	return api.CommitImport200JSONResponse(toImportSummary(sum)), nil
}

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
