package http

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/imports"
)

// upload posts data as a multipart/form-data file called filename to
// /v1/imports, with token as the bearer ("" sends none), and returns the
// response.
func (a *testAPI) upload(token, filename string, data []byte) *httptest.ResponseRecorder {
	a.t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, err := mw.CreateFormFile("file", filename)
	if err != nil {
		a.t.Fatal(err)
	}
	fw.Write(data)
	mw.Close()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/v1/imports", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	a.h.ServeHTTP(rec, req)
	return rec
}

const apiImportFile = `| Date | Name | Amount | Weight |
|---|---|---|---|
| 2025-03-14 | Bench-Press | 3x10 | 135 |
| 2025-03-14 | Cable Fly | 3x12 | 30 |
| 2025-03-14 | Bicep Curl + Hammer Curl | 3x12 ; 3x10 | 30 ; 25 |
| 2025-03-14 | Cable Fly | lots | 30 |
`

func TestImportFlowOverHTTP(t *testing.T) {
	a := newTestAPI(t)
	bench := newExercise(t, a, tokMember, "Bench Press", nil)
	newExercise(t, a, tokMember, "Bicep Curl", nil)
	newExercise(t, a, tokMember, "Hammer Curl", nil)
	group := firstGroup(t, a, tokMember)

	rec := a.upload(tokMember, "../log.md", []byte(apiImportFile))
	if rec.Code != 201 {
		t.Fatalf("upload = %d %s", rec.Code, rec.Body)
	}
	var rv api.ImportReview
	json.Unmarshal(rec.Body.Bytes(), &rv)
	if rv.Import.Status != "review" || rv.Import.FileName != "log.md" || rv.NeedsDate || len(rv.Rows) != 4 || len(rv.Names) != 4 {
		t.Fatalf("review = %+v", rv)
	}
	kinds := map[string]api.ImportMatchKind{}
	for _, n := range rv.Names {
		kinds[n.Name] = n.Kind
	}
	if kinds["Bench-Press"] != "similar" || kinds["Cable Fly"] != "new" || kinds["Bicep Curl"] != "exact" {
		t.Fatalf("kinds = %v", kinds)
	}
	if rv.Rows[3].Status != "problem" || rv.Rows[3].Problem.IsNull() || !strings.Contains(rv.Rows[3].Raw, "lots") {
		t.Fatalf("problem row = %+v", rv.Rows[3])
	}
	if rv.Rows[0].Members[0].Sets[0].Segments[0].Weight != 13500 || rv.Rows[0].Date.IsNull() {
		t.Fatalf("row 0 = %+v", rv.Rows[0])
	}
	id := rv.Import.Id

	// The import is only visible to its owner.
	wantError(t, a.call("GET", "/v1/imports/"+id, tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	wantError(t, a.call("POST", "/v1/imports/"+id+"/undo", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)

	// Commit is blocked until every name is answered.
	rec = a.call("POST", "/v1/imports/"+id+"/commit", tokMember, `{"resolutions":[]}`)
	var e api.Error
	json.Unmarshal(rec.Body.Bytes(), &e)
	if rec.Code != 409 || e.Error.Code != "import_decisions_pending" || e.Error.Details == nil || len(*e.Error.Details) != 2 {
		t.Fatalf("pending = %d %s", rec.Code, rec.Body)
	}
	var sum api.ImportSummary
	a.jsonCall("POST", "/v1/imports/"+id+"/commit", tokMember, map[string]any{"resolutions": []map[string]any{
		{"name": "Bench-Press", "action": "same", "exercise_id": bench.Id},
		{"name": "Cable Fly", "action": "new", "muscle_group_ids": []string{group}},
	}}, 200, &sum)
	if sum.Status != "imported" || sum.Workouts != 1 || sum.Entries != 3 || sum.ProblemRows != 1 || sum.ExercisesCreated != 1 || sum.AliasesCreated != 1 {
		t.Fatalf("summary = %+v", sum)
	}
	var list api.ImportList
	a.jsonCall("GET", "/v1/imports", tokMember, nil, 200, &list)
	if len(list.Items) != 1 {
		t.Fatal("list")
	}
	a.jsonCall("GET", "/v1/imports", tokAdmin, nil, 200, &list)
	if len(list.Items) != 0 {
		t.Fatal("another user's imports listed")
	}
	// The workout is in the history and carries the import's data.
	var page api.WorkoutPage
	a.jsonCall("GET", "/v1/workouts", tokMember, nil, 200, &page)
	if len(page.Items) != 1 {
		t.Fatalf("history = %+v", page)
	}

	wantError(t, a.call("DELETE", "/v1/imports/"+id, tokMember, ""), 409, "import_committed")
	a.jsonCall("POST", "/v1/imports/"+id+"/undo", tokMember, nil, 200, &sum)
	if sum.Status != "undone" || sum.Workouts != 0 {
		t.Fatalf("undone = %+v", sum)
	}
	a.jsonCall("GET", "/v1/workouts", tokMember, nil, 200, &page)
	if len(page.Items) != 0 {
		t.Fatal("workouts survived undo")
	}
	var exs api.ExerciseList
	a.jsonCall("GET", "/v1/exercises", tokMember, nil, 200, &exs)
	if len(exs.Items) != 3 {
		t.Fatalf("exercises after undo = %d", len(exs.Items))
	}
	a.jsonCall("DELETE", "/v1/imports/"+id, tokMember, nil, 204, nil)
}

func TestImportUploadValidation(t *testing.T) {
	a := newTestAPI(t)
	wantError(t, a.upload(tokMember, "notes.txt", []byte("| Name | Amount | Weight |")), 400, "unsupported_format")
	wantError(t, a.upload(tokMember, "a.csv", []byte("Foo,Bar\n1,2\n")), 400, "invalid_import_file")
	wantError(t, a.upload(tokMember, "a.csv", []byte("Name,Amount,Weight\n")), 400, "invalid_import_file")
	wantError(t, a.upload(tokMember, "a.xlsx", []byte("not a zip")), 400, "invalid_import_file")
	wantError(t, a.upload("", "a.csv", []byte("x")), 401, api.ErrorErrorCodeUnauthenticated)
	// A file over the upload cap is 413; just under the usual 1 MB cap is fine.
	big := []byte("Name,Amount,Weight\n" + strings.Repeat("Row,3x10,100\n", 120_000)) // ~1.5 MB
	if rec := a.upload(tokMember, "big.csv", big); rec.Code != 201 && rec.Code != 400 {
		t.Fatalf("1.5 MB upload = %d", rec.Code)
	}
	huge := bytes.Repeat([]byte("x"), 5<<20+10)
	wantError(t, a.upload(tokMember, "huge.csv", huge), 413, api.ErrorErrorCodeRequestTooLarge)
	// JSON bodies keep the 1 MB cap.
	rec := a.call("POST", "/v1/imports/1/commit", tokMember, `{"resolutions":[],"routine":"`+strings.Repeat("x", 2<<20)+`"}`)
	wantError(t, rec, 413, api.ErrorErrorCodeRequestTooLarge)
}

func TestImportCSVAndTemplate(t *testing.T) {
	a := newTestAPI(t)
	rec := a.call("GET", "/v1/imports/template", tokMember, "")
	if rec.Code != 200 || !strings.Contains(rec.Header().Get("Content-Disposition"), "plate-pusher-import-template.xlsx") ||
		!strings.Contains(rec.Header().Get("Content-Type"), "spreadsheetml") {
		t.Fatalf("template = %d %v", rec.Code, rec.Header())
	}
	tbl, err := imports.ReadXLSX(rec.Body.Bytes())
	if err != nil || len(tbl.Rows) != 2 {
		t.Fatalf("template content: %v", err)
	}
	// The template uploads back in as a review.
	up := a.upload(tokMember, "template.xlsx", rec.Body.Bytes())
	if up.Code != 201 {
		t.Fatalf("upload template = %d %s", up.Code, up.Body)
	}
	// A file without a Date column asks for its date.
	up = a.upload(tokMember, "a.csv", []byte("Name,Amount,Weight\nPull Up,3x8,BW\n"))
	var rv api.ImportReview
	json.Unmarshal(up.Body.Bytes(), &rv)
	if up.Code != 201 || !rv.NeedsDate {
		t.Fatalf("needs date: %d %+v", up.Code, rv)
	}
	wantError(t, a.call("POST", "/v1/imports/"+rv.Import.Id+"/commit", tokMember, `{"resolutions":[{"name":"Pull Up","action":"new","muscle_group_ids":["`+firstGroup(t, a, tokMember)+`"]}]}`), 400, api.ErrorErrorCodeInvalidRequest)
	var sum api.ImportSummary
	a.jsonCall("POST", "/v1/imports/"+rv.Import.Id+"/commit", tokMember, map[string]any{"date": "2025-05-01", "routine": "Pull day",
		"resolutions": []map[string]any{{"name": "Pull Up", "action": "new", "muscle_group_ids": []string{firstGroup(t, a, tokMember)}}}}, 200, &sum)
	if sum.Workouts != 1 || sum.Sets != 3 {
		t.Fatalf("%+v", sum)
	}
}

func TestUndoPreviewAndKeepExercisesOverHTTP(t *testing.T) {
	a := newTestAPI(t)
	g := firstGroup(t, a, tokMember)
	// commit uploads a one-row log as the member, imports it with Cable Fly as a
	// new exercise, and returns the import's id.
	commit := func() string {
		rec := a.upload(tokMember, "log.md", []byte("| Date | Name | Amount | Weight |\n|---|---|---|---|\n| 2025-03-14 | Cable Fly | 3x12 | 30 |\n"))
		var rv api.ImportReview
		json.Unmarshal(rec.Body.Bytes(), &rv)
		a.jsonCall("POST", "/v1/imports/"+rv.Import.Id+"/commit", tokMember, map[string]any{"resolutions": []map[string]any{{"name": "Cable Fly", "action": "new", "muscle_group_ids": []string{g}}}}, 200, nil)
		return rv.Import.Id
	}
	id := commit()
	var pv api.ImportUndoPreview
	a.jsonCall("GET", "/v1/imports/"+id+"/undo-preview", tokMember, nil, 200, &pv)
	if pv.Workouts != 1 || pv.Sets != 3 || len(pv.Exercises) != 1 || pv.Exercises[0] != "Cable Fly" || len(pv.Aliases) != 0 || pv.Supersets == nil {
		t.Fatalf("preview = %+v", pv)
	}
	wantError(t, a.call("GET", "/v1/imports/"+id+"/undo-preview", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	// Keep the exercises: only the workouts go.
	var sum api.ImportSummary
	a.jsonCall("POST", "/v1/imports/"+id+"/undo", tokMember, map[string]any{"keep_exercises": true}, 200, &sum)
	if sum.Status != "undone" {
		t.Fatalf("%+v", sum)
	}
	var exs api.ExerciseList
	a.jsonCall("GET", "/v1/exercises", tokMember, nil, 200, &exs)
	if len(exs.Items) != 1 || exs.Items[0].Name != "Cable Fly" {
		t.Fatalf("exercises = %+v", exs.Items)
	}
	wantError(t, a.call("GET", "/v1/imports/"+id+"/undo-preview", tokMember, ""), 409, "import_not_undoable")
	// No body keeps today's behaviour: the exercise goes too.
	a.jsonCall("DELETE", "/v1/exercises/"+exs.Items[0].Id, tokMember, nil, 204, nil)
	id2 := commit()
	a.jsonCall("POST", "/v1/imports/"+id2+"/undo", tokMember, nil, 200, &sum)
	a.jsonCall("GET", "/v1/exercises", tokMember, nil, 200, &exs)
	if len(exs.Items) != 0 {
		t.Fatalf("exercises after a plain undo = %+v", exs.Items)
	}
}

func TestImportSavesARoutineOverHTTP(t *testing.T) {
	a := newTestAPI(t)
	g := firstGroup(t, a, tokMember)
	// up uploads a one-row log as the member and returns its review, without
	// importing it.
	up := func() api.ImportReview {
		rec := a.upload(tokMember, "log.md", []byte("| Date | Name | Amount | Weight |\n|---|---|---|---|\n| 2025-03-14 | Cable Fly | 3x12 | 30 |\n"))
		var rv api.ImportReview
		json.Unmarshal(rec.Body.Bytes(), &rv)
		return rv
	}
	res := []map[string]any{{"name": "Cable Fly", "action": "new", "muscle_group_ids": []string{g}}}
	rv := up()
	wantError(t, a.call("POST", "/v1/imports/"+rv.Import.Id+"/commit", tokMember, jsonOf(t, map[string]any{"resolutions": res, "save_routine": map[string]any{"name": "  "}})), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("POST", "/v1/imports/"+rv.Import.Id+"/commit", tokMember, jsonOf(t, map[string]any{"resolutions": res, "save_routine": map[string]any{"name": "x", "group_id": "99999"}})), 400, api.ErrorErrorCodeInvalidRequest)
	var sum api.ImportSummary
	a.jsonCall("POST", "/v1/imports/"+rv.Import.Id+"/commit", tokMember, map[string]any{"resolutions": res, "save_routine": map[string]any{"name": "My Fly Day"}}, 200, &sum)
	if sum.RoutinesCreated != 1 {
		t.Fatalf("%+v", sum)
	}
	var routines api.RoutineList
	a.jsonCall("GET", "/v1/routines", tokMember, nil, 200, &routines)
	if len(routines.Items) != 1 || routines.Items[0].Name != "My Fly Day" || routines.Items[0].ItemCount != 1 {
		t.Fatalf("routines = %+v", routines.Items)
	}
	var pv api.ImportUndoPreview
	a.jsonCall("GET", "/v1/imports/"+rv.Import.Id+"/undo-preview", tokMember, nil, 200, &pv)
	if len(pv.Routines) != 1 || pv.Routines[0] != "My Fly Day" {
		t.Fatalf("preview = %+v", pv)
	}
	a.jsonCall("POST", "/v1/imports/"+rv.Import.Id+"/undo", tokMember, map[string]any{"keep_exercises": true}, 200, &sum)
	a.jsonCall("GET", "/v1/routines", tokMember, nil, 200, &routines)
	if len(routines.Items) != 0 {
		t.Fatalf("routine survived undo: %+v", routines.Items)
	}
	// Another user's routine group can't be used (tenancy): covered by the 400 above.
}

// uploadForm posts fields to /v1/imports as multipart/form-data with token as
// the bearer, and returns the response. The field "file" is sent as a file
// called log.md, the others as plain fields.
func (a *testAPI) uploadForm(token string, fields map[string]string) *httptest.ResponseRecorder {
	a.t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for k, v := range fields {
		if k == "file" {
			fw, _ := mw.CreateFormFile("file", "log.md")
			fw.Write([]byte(v))
			continue
		}
		mw.WriteField(k, v)
	}
	mw.Close()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/v1/imports", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	a.h.ServeHTTP(rec, req)
	return rec
}

const apiPastedText = "Push Hybrid 3/12\n" +
	"Name\tAmount\tWeight\n" +
	"Cable Raise\t15x12x10\t10\n" +
	"Military Press\t3 x 14\tBar + 5LBS\n" +
	"Chest Fly Superset Push Up\t3 x 10\t10 LBS\n"

func TestImportPastedTextOverHTTP(t *testing.T) {
	a := newTestAPI(t)
	group := firstGroup(t, a, tokMember)

	rec := a.uploadForm(tokMember, map[string]string{"text": apiPastedText})
	if rec.Code != 201 {
		t.Fatalf("upload = %d %s", rec.Code, rec.Body)
	}
	var rv api.ImportReview
	json.Unmarshal(rec.Body.Bytes(), &rv)
	if rv.Import.FileName != "Pasted text" || rv.Import.Format != "markdown" || !rv.NeedsDate || len(rv.Rows) != 3 {
		t.Fatalf("review = %+v", rv)
	}
	if rv.DateHint == nil || *rv.DateHint != "03-12" || rv.RoutineHint == nil || *rv.RoutineHint != "Push Hybrid" {
		t.Fatalf("hints = %v %v", rv.DateHint, rv.RoutineHint)
	}
	if m := rv.Rows[0].Members[0]; m.Style != "drop" || len(m.Sets) != 1 || len(m.Sets[0].Segments) != 3 {
		t.Fatalf("drop row = %+v", m)
	}
	if w := rv.Rows[1].Members[0].Sets[0].Segments[0].Weight; w != 500 {
		t.Fatalf("Bar + 5 = %d", w)
	}
	if len(rv.Rows[2].Members) != 2 {
		t.Fatalf("superset row = %+v", rv.Rows[2])
	}
	// The hints survive a reload of the review.
	var again api.ImportReview
	a.jsonCall("GET", "/v1/imports/"+rv.Import.Id, tokMember, nil, 200, &again)
	if again.DateHint == nil || *again.DateHint != "03-12" {
		t.Fatalf("reloaded hints = %+v", again)
	}

	var res []map[string]any
	for _, n := range rv.Names {
		res = append(res, map[string]any{"name": n.Name, "action": "new", "muscle_group_ids": []string{group}})
	}
	var sum api.ImportSummary
	a.jsonCall("POST", "/v1/imports/"+rv.Import.Id+"/commit", tokMember,
		map[string]any{"resolutions": res, "date": "2026-03-12", "routine": "Push Hybrid"}, 200, &sum)
	if sum.Workouts != 1 || sum.Entries != 3 {
		t.Fatalf("summary = %+v", sum)
	}
}

func TestImportPastedTextValidation(t *testing.T) {
	a := newTestAPI(t)
	wantError(t, a.uploadForm(tokMember, map[string]string{"text": "  \n "}), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.uploadForm(tokMember, map[string]string{"text": "Just notes\nRow\t3x10\t30"}), 400, "invalid_import_file")
	wantError(t, a.uploadForm(tokMember, map[string]string{"text": apiPastedText, "file": apiImportFile}), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.uploadForm(tokMember, map[string]string{"other": "x"}), 400, api.ErrorErrorCodeInvalidRequest)
}

func TestImportRowEditOverHTTP(t *testing.T) {
	a := newTestAPI(t)
	newExercise(t, a, tokMember, "Bench Press", nil)
	newExercise(t, a, tokMember, "Bicep Curl", nil)
	newExercise(t, a, tokMember, "Hammer Curl", nil)
	group := firstGroup(t, a, tokMember)

	var rv api.ImportReview
	rec := a.upload(tokMember, "log.md", []byte(apiImportFile))
	json.Unmarshal(rec.Body.Bytes(), &rv)
	id := rv.Import.Id
	if c := rv.Rows[3].Cells; c.Name != "Cable Fly" || c.Amount != "lots" || c.Weight != "30" || c.Date != "2025-03-14" || rv.Rows[3].Edited {
		t.Fatalf("cells = %+v", rv.Rows[3])
	}

	// A problem row fixed in place reads as ok and keeps its line and raw text.
	editRow(a, id, 6, map[string]any{"date": "2025-03-14", "name": "Cable Fly", "amount": "3x8", "weight": "35"}, &rv)
	r := rv.Rows[3]
	if r.Status != "ok" || !r.Edited || r.Line != 6 || !strings.Contains(r.Raw, "lots") || r.Cells.Amount != "3x8" {
		t.Fatalf("fixed row = %+v", r)
	}
	if s := r.Members[0].Sets; len(s) != 3 || s[0].Segments[0].Reps.MustGet() != 8 || s[0].Segments[0].Weight != 3500 {
		t.Fatalf("fixed sets = %+v", s)
	}

	// An edit that still can't be read stays a problem with the new reason.
	editRow(a, id, 6, map[string]any{"date": "2025-03-14", "name": "Cable Fly", "amount": "3x8", "weight": "heavy"}, &rv)
	if rv.Rows[3].Status != "problem" || !strings.Contains(rv.Rows[3].Problem.MustGet(), "heavy") {
		t.Fatalf("still a problem = %+v", rv.Rows[3])
	}
	editRow(a, id, 6, map[string]any{"date": "2025-03-14", "name": "Cable Fly", "amount": "3x8", "weight": "35"}, &rv)

	// An ok row can be changed too, and a new name joins the names to answer.
	editRow(a, id, 3, map[string]any{"date": "2025-03-14", "name": "Incline Press", "amount": "4x6", "weight": "155"}, &rv)
	names := map[string]bool{}
	for _, n := range rv.Names {
		names[n.Name] = true
	}
	if !names["Incline Press"] || names["Bench-Press"] {
		t.Fatalf("names = %v", names)
	}

	// Unknown line, too-long cell, another user's import.
	edit := "/v1/imports/" + id + "/rows/edit"
	body := `{"lines":[3],"changes":{"name":"x"}}`
	wantError(t, a.call("POST", edit, tokMember, `{"lines":[99],"changes":{"name":"x"}}`), 400, api.ErrorErrorCodeInvalidRequest)
	long := strings.Repeat("a", 501)
	wantError(t, a.call("POST", edit, tokMember, `{"lines":[3],"changes":{"name":"`+long+`"}}`), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("POST", edit, tokAdmin, body), 404, api.ErrorErrorCodeNotFound)

	var sum api.ImportSummary
	a.jsonCall("POST", "/v1/imports/"+id+"/commit", tokMember, map[string]any{"resolutions": []map[string]any{
		{"name": "Incline Press", "action": "new", "muscle_group_ids": []string{group}},
		{"name": "Cable Fly", "action": "new", "muscle_group_ids": []string{group}},
	}}, 200, &sum)
	if sum.ProblemRows != 0 || sum.Entries != 4 || sum.Sets != 4+3+6+3 { // the superset row is 3 rounds of 2
		t.Fatalf("summary = %+v", sum)
	}

	// Once imported, rows can't change.
	wantError(t, a.call("POST", edit, tokMember, body), 409, "import_not_in_review")
}

func TestImportRowEditPastedOverHTTP(t *testing.T) {
	a := newTestAPI(t)
	var rv api.ImportReview
	json.Unmarshal(a.uploadForm(tokMember, map[string]string{"text": apiPastedText}).Body.Bytes(), &rv)
	// Pasted text keeps its rule: three x-separated numbers are one drop set.
	// An undated paste ignores the edited date.
	editRow(a, rv.Import.Id, 4, map[string]any{"date": "2025-01-01", "name": "Military Press", "amount": "12x10x8", "weight": "40>30>20"}, &rv)
	r := rv.Rows[1]
	if r.Status != "ok" || r.Members[0].Style != "drop" || len(r.Members[0].Sets) != 1 || !r.Date.IsNull() {
		t.Fatalf("pasted edit = %+v", r)
	}
}

// editRow sets the cells in changes on row line of the import id in a, as the
// member, and reads the review back into rv.
func editRow(a *testAPI, id string, line int, changes map[string]any, rv *api.ImportReview) {
	a.t.Helper()
	var res api.ImportRowsResult
	a.jsonCall("POST", "/v1/imports/"+id+"/rows/edit", tokMember, map[string]any{"lines": []int{line}, "changes": changes}, 200, &res)
	*rv = res.Review
}
