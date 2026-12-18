package http

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

// The logging audit (issue #63, docs/security.md): a whole import (upload,
// review, a failed parse, commit, undo) and both exports leave no file name,
// exercise name, note, weight, token or password in the logs. The handler
// here is a plain one at debug level, so it checks what the call sites pass,
// not just what the redacting handler would hide.
func TestImportAndExportContentsNeverReachLogs(t *testing.T) {
	var logs bytes.Buffer
	prev := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(prev) })

	a := newTestAPI(t)
	group := firstGroup(t, a, tokMember)
	const file = `| Date | Name | Amount | Weight | Notes |
|---|---|---|---|---|
| 2025-03-14 | Qzmarker Press | 3x10 | 987.5 | Vxnote slow |
| 2025-03-14 | Qzmarker Press | lots | 30 | |
`
	markers := []string{"Qzmarker", "Vxnote", "987.5", "98750", "Wkfile", tokMember, testPassword}

	// A file that fails to parse logs at most an error type.
	wantError(t, a.upload(tokMember, "Wkfile-broken.xlsx", []byte("not a zip")), 400, "invalid_import_file")

	rec := a.upload(tokMember, "Wkfile-log.md", []byte(file))
	if rec.Code != 201 {
		t.Fatalf("upload = %d %s", rec.Code, rec.Body)
	}
	var rv api.ImportReview
	json.Unmarshal(rec.Body.Bytes(), &rv)
	id := rv.Import.Id
	a.jsonCall("GET", "/v1/imports/"+id, tokMember, nil, 200, nil)
	a.jsonCall("POST", "/v1/imports/"+id+"/rows/edit", tokMember,
		map[string]any{"lines": []int{4}, "changes": map[string]any{"name": "Qzmarker Fly", "notes": "Vxnote"}}, 200, nil)
	a.jsonCall("POST", "/v1/imports/"+id+"/rows/skip", tokMember, map[string]any{"lines": []int{4}}, 200, nil)
	wantError(t, a.call("POST", "/v1/imports/"+id+"/rows/skip", tokMember, `{"lines":[98750]}`), 400, api.ErrorErrorCodeInvalidRequest)
	a.jsonCall("POST", "/v1/imports/"+id+"/edits/undo", tokMember, nil, 200, nil)
	a.jsonCall("POST", "/v1/imports/"+id+"/edits/redo", tokMember, nil, 200, nil)
	a.jsonCall("POST", "/v1/imports/"+id+"/commit", tokMember, map[string]any{"resolutions": []map[string]any{
		{"name": "Qzmarker Press", "action": "new", "muscle_group_ids": []string{group}},
	}}, 200, nil)

	for _, p := range []string{"/v1/exports/workouts.csv", "/v1/exports/backup.json"} {
		rec := a.call("GET", p, tokMember, "")
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), "Qzmarker") {
			t.Fatalf("%s = %d, want the marker in the export itself", p, rec.Code)
		}
	}
	a.jsonCall("POST", "/v1/imports/"+id+"/undo", tokMember, nil, 200, nil)

	out := logs.String()
	for _, m := range markers {
		if strings.Contains(out, m) {
			t.Errorf("logs contain %q:\n%s", m, out)
		}
	}
}
