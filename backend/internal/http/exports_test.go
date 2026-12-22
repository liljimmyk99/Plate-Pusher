package http

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

// importLog uploads file, a small dated Markdown log, to a as the member and
// commits it, creating each of names as a new exercise in the member's first
// muscle group. A refused upload fails t.
func importLog(t *testing.T, a *testAPI, file string, names ...string) {
	t.Helper()
	g := firstGroup(t, a, tokMember)
	rec := a.upload(tokMember, "log.md", []byte(file))
	if rec.Code != 201 {
		t.Fatalf("upload = %d %s", rec.Code, rec.Body)
	}
	var rv api.ImportReview
	json.Unmarshal(rec.Body.Bytes(), &rv)
	var res []map[string]any
	for _, n := range names {
		res = append(res, map[string]any{"name": n, "action": "new", "muscle_group_ids": []string{g}})
	}
	a.jsonCall("POST", "/v1/imports/"+rv.Import.Id+"/commit", tokMember, map[string]any{"resolutions": res}, 200, nil)
}

const exportLog = `| Date | Name | Amount | Weight |
|---|---|---|---|
| 2025-03-14 | Row | 3x10 | 95 |
| 2025-03-20 | Squat | 3x5 | 85/75/65 |
`

func TestExportWorkoutsCSV(t *testing.T) {
	a := newTestAPI(t)
	var st api.ExportStatus
	a.jsonCall("GET", "/v1/exports/status", tokMember, nil, 200, &st)
	if !st.WorkoutsCsv.IsNull() || !st.BackupJson.IsNull() {
		t.Fatalf("fresh status = %+v", st)
	}
	importLog(t, a, exportLog, "Row", "Squat")

	rec := a.call("GET", "/v1/exports/workouts.csv", tokMember, "")
	if rec.Code != 200 || !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/csv") ||
		!strings.Contains(rec.Header().Get("Content-Disposition"), `filename="plate-pusher-workouts.csv"`) {
		t.Fatalf("export = %d %v", rec.Code, rec.Header())
	}
	want := "Date,Routine,Name,Amount,Weight,Notes\n2025-03-14,,Row,3x10,95,\n2025-03-20,,Squat,3x5,85/75/65,\n"
	if rec.Body.String() != want {
		t.Fatalf("body = %q", rec.Body.String())
	}
	// Date range.
	rec = a.call("GET", "/v1/exports/workouts.csv?from=2025-03-15&to=2025-03-31", tokMember, "")
	if got := rec.Body.String(); got != "Date,Routine,Name,Amount,Weight,Notes\n2025-03-20,,Squat,3x5,85/75/65,\n" {
		t.Fatalf("range = %q", got)
	}
	wantError(t, a.call("GET", "/v1/exports/workouts.csv?from=2025-04-01&to=2025-03-01", tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("GET", "/v1/exports/workouts.csv?from=nope", tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)
	wantError(t, a.call("GET", "/v1/exports/workouts.csv", "", ""), 401, api.ErrorErrorCodeUnauthenticated)
	// Another user's export is empty, and its status is untouched.
	if got := a.call("GET", "/v1/exports/workouts.csv", tokAdmin, "").Body.String(); got != "Date,Routine,Name,Amount,Weight,Notes\n" {
		t.Fatalf("other user = %q", got)
	}
	// The member's status shows the export, and exporting changed no workout.
	a.jsonCall("GET", "/v1/exports/status", tokMember, nil, 200, &st)
	if st.WorkoutsCsv.IsNull() || !st.BackupJson.IsNull() {
		t.Fatalf("status = %+v", st)
	}
	var page api.WorkoutPage
	a.jsonCall("GET", "/v1/workouts", tokMember, nil, 200, &page)
	if len(page.Items) != 2 {
		t.Fatalf("workouts = %d", len(page.Items))
	}
}

func TestExportedCSVUploadsBackAsAReview(t *testing.T) {
	a := newTestAPI(t)
	importLog(t, a, exportLog, "Row", "Squat")
	csv := a.call("GET", "/v1/exports/workouts.csv", tokMember, "").Body.Bytes()
	rec := a.upload(tokMember, "export.csv", csv)
	var rv api.ImportReview
	json.Unmarshal(rec.Body.Bytes(), &rv)
	if rec.Code != 201 || rv.NeedsDate || len(rv.Rows) != 2 {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	for _, n := range rv.Names {
		if n.Kind != "exact" {
			t.Fatalf("%s is %s", n.Name, n.Kind)
		}
	}
	for _, r := range rv.Rows {
		if r.Status != "ok" {
			t.Fatalf("row %+v", r)
		}
	}
}

func TestExportBackupJSON(t *testing.T) {
	a := newTestAPI(t)
	importLog(t, a, exportLog, "Row", "Squat")
	rec := a.call("GET", "/v1/exports/backup.json", tokMember, "")
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "application/json" ||
		!strings.Contains(rec.Header().Get("Content-Disposition"), `filename="plate-pusher-backup.json"`) {
		t.Fatalf("backup = %d %v", rec.Code, rec.Header())
	}
	var doc struct {
		Version   int               `json:"version"`
		Exercises []json.RawMessage `json:"exercises"`
		Workouts  []struct {
			Date    string `json:"date"`
			Entries []struct {
				Sets []struct {
					Segments []struct {
						Weight int64 `json:"weight"`
					} `json:"segments"`
				} `json:"sets"`
			} `json:"entries"`
		} `json:"workouts"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
		t.Fatalf("%v\n%s", err, rec.Body)
	}
	if doc.Version != 2 || len(doc.Exercises) != 2 || len(doc.Workouts) != 2 || doc.Workouts[1].Entries[0].Sets[2].Segments[0].Weight != 6500 {
		t.Fatalf("doc = %+v", doc)
	}
	// Status records the backup, not the CSV; another user's backup is empty of this data.
	var st api.ExportStatus
	a.jsonCall("GET", "/v1/exports/status", tokMember, nil, 200, &st)
	if st.BackupJson.IsNull() || !st.WorkoutsCsv.IsNull() {
		t.Fatalf("status = %+v", st)
	}
	other := a.call("GET", "/v1/exports/backup.json", tokAdmin, "")
	if strings.Contains(other.Body.String(), "Squat") {
		t.Fatal("another user's data in the backup")
	}
	wantError(t, a.call("GET", "/v1/exports/backup.json", "", ""), 401, api.ErrorErrorCodeUnauthenticated)
}
