package http

import (
	"encoding/json"
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
)

func TestImportRowRoutesOverHTTP(t *testing.T) {
	a := newTestAPI(t)
	var rv api.ImportReview
	json.Unmarshal(a.upload(tokMember, "log.md", []byte(apiImportFile)).Body.Bytes(), &rv)
	if rv.History.CanUndo || rv.History.CanRedo {
		t.Fatalf("history = %+v", rv.History)
	}
	base := "/v1/imports/" + rv.Import.Id
	var res api.ImportRowsResult
	a.jsonCall("POST", base+"/rows/edit", tokMember,
		map[string]any{"lines": []int{3, 6}, "changes": map[string]any{"amount": "3x8"}}, 200, &res)
	if res.Changed != 2 || res.StillWithProblems != 0 || !res.History.CanUndo || res.Review.Rows[3].Status != "ok" ||
		res.Review.Rows[3].Cells.Weight != "30" || !res.Review.Rows[3].Edited {
		t.Fatalf("edit = %+v", res)
	}
	a.jsonCall("POST", base+"/rows/skip", tokMember, map[string]any{"lines": []int{6}}, 200, &res)
	if res.Changed != 1 || res.Review.Rows[3].Status != "skipped" || res.Review.Import.SkippedRows != 1 {
		t.Fatalf("skip = %+v", res)
	}
	a.jsonCall("POST", base+"/rows/restore", tokMember, map[string]any{"lines": []int{6}}, 200, &res)
	if res.Review.Rows[3].Status != "ok" {
		t.Fatalf("restore = %+v", res)
	}
	a.jsonCall("POST", base+"/rows/revert", tokMember, map[string]any{"lines": []int{6}}, 200, &res)
	if res.StillWithProblems != 1 || res.Review.Rows[3].Status != "problem" || res.Review.Rows[3].Edited {
		t.Fatalf("revert = %+v", res)
	}
	a.jsonCall("POST", base+"/edits/undo", tokMember, nil, 200, &res)
	if !res.History.CanRedo || !res.Review.History.CanRedo || res.Review.Rows[3].Status != "ok" {
		t.Fatalf("undo = %+v", res)
	}
	var h api.ImportEditHistory
	a.jsonCall("GET", base+"/edits", tokMember, nil, 200, &h)
	if len(h.Items) != 4 || h.Items[0].Action != "revert" || !h.Items[0].Undone || h.Items[3].Action != "edit" ||
		h.Items[3].RowsChanged != 2 || len(h.Items[3].Fields) != 1 || h.Trimmed {
		t.Fatalf("edits = %+v", h)
	}
	a.jsonCall("POST", base+"/edits/redo", tokMember, nil, 200, &res)
	wantError(t, a.call("POST", base+"/edits/redo", tokMember, ""), 400, api.ErrorErrorCodeInvalidRequest)

	bad := api.ErrorErrorCodeInvalidRequest
	wantError(t, a.call("POST", base+"/rows/skip", tokMember, `{"lines":[]}`), 400, bad)
	wantError(t, a.call("POST", base+"/rows/skip", tokMember, `{"lines":[99]}`), 400, bad)
	wantError(t, a.call("POST", base+"/rows/edit", tokMember, `{"lines":[3],"changes":{}}`), 400, bad)
	wantError(t, a.call("POST", base+"/rows/skip", tokAdmin, `{"lines":[3]}`), 404, api.ErrorErrorCodeNotFound)
	wantError(t, a.call("GET", base+"/edits", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
	wantError(t, a.call("POST", base+"/edits/undo", tokAdmin, ""), 404, api.ErrorErrorCodeNotFound)
}
