package imports

import (
	"bytes"
	"reflect"
	"strings"
	"testing"
)

// set returns a one-segment set of reps at weight (hundredths of a pound).
func set(weight, reps int64) Set { return Set{Segments: []Segment{{Weight: weight, Reps: reps}}} }

// one returns an export entry with one weight_reps exercise called name, of load
// type load, with these sets. Its date and routine are fixed.
func one(name, load string, sets ...Set) ExportEntry {
	return ExportEntry{Date: "2025-03-14", Routine: "Pull", Members: []ExportMember{{Name: name, Tracking: TrackingWeightReps, Load: load, Sets: sets}}}
}

func TestExportRecords(t *testing.T) {
	cases := []struct {
		title      string
		e          ExportEntry
		wantAmount []string
		wantWeight []string
	}{
		{"uniform", one("Row", "weighted", set(9500, 10), set(9500, 10), set(9500, 10)), []string{"3x10"}, []string{"95"}},
		{"decimal", one("Curl", "weighted", set(5250, 12)), []string{"1x12"}, []string{"52.5"}},
		{"per-set weights", one("Squat", "weighted", set(8500, 5), set(7500, 5), set(6500, 5)), []string{"3x5"}, []string{"85/75/65"}},
		{"per-set reps", one("Fly", "weighted", set(4000, 15), set(4000, 12), set(4000, 12)), []string{"15x12x12"}, []string{"40"}},
		{"two sets, different reps", one("Fly", "weighted", set(4000, 15), set(4500, 12)), []string{"1x15", "1x12"}, []string{"40", "45"}},
		{"bodyweight", one("Dip", "bodyweight", set(2500, 8), set(0, 8)), []string{"2x8"}, []string{"BW + 25/BW"}},
		{"bodyweight plain", one("Pull Up", "bodyweight", set(0, 8), set(0, 8)), []string{"2x8"}, []string{"BW"}},
		{"assisted", one("Assisted Pull Up", "assisted", set(500, 8), set(500, 8)), []string{"2x8"}, []string{"5 pound assist"}},
		{"drop", one("Curl", "weighted", Set{[]Segment{{4000, 12, 0, false}, {3000, 10, 0, false}, {2000, 8, 0, false}}}), []string{"12>10>8"}, []string{"40>30>20"}},
		{"two drops", one("Curl", "weighted", Set{[]Segment{{3000, 10, 0, false}, {2000, 8, 0, false}}}, Set{[]Segment{{3000, 10, 0, false}, {2000, 8, 0, false}}}), []string{"2x10>8"}, []string{"30>20"}},
		{"unplanned drop on one set", one("Curl", "weighted", set(3000, 10), Set{[]Segment{{3000, 10, 0, false}, {2000, 8, 0, false}}}, set(3000, 10)),
			[]string{"1x10", "10>8", "1x10"}, []string{"30", "30>20", "30"}},
		{"duration", ExportEntry{Date: "d", Members: []ExportMember{{Name: "Plank", Tracking: TrackingDuration, Load: "weighted", Sets: []Set{
			{[]Segment{{0, 0, 60, false}}}, {[]Segment{{0, 0, 60, false}}}, {[]Segment{{0, 0, 60, false}}}}}}}, []string{"3x60s"}, []string{"0"}},
		{"duration varying", ExportEntry{Date: "d", Members: []ExportMember{{Name: "Plank", Tracking: TrackingDuration, Load: "weighted", Sets: []Set{
			{[]Segment{{0, 0, 60, false}}}, {[]Segment{{0, 0, 45, false}}}}}}}, []string{"1x60s", "1x45s"}, []string{"0", "0"}},
	}
	for _, tc := range cases {
		t.Run(tc.title, func(t *testing.T) {
			recs := tc.e.Records()
			if len(recs) != len(tc.wantAmount) {
				t.Fatalf("records = %v", recs)
			}
			for i, r := range recs {
				if r[3] != tc.wantAmount[i] || r[4] != tc.wantWeight[i] {
					t.Errorf("record %d = %q @ %q, want %q @ %q", i, r[3], r[4], tc.wantAmount[i], tc.wantWeight[i])
				}
			}
		})
	}
}

// Every case above must read back to the same sets (what "imports back in" means).
func TestExportedRowsParseBackToTheSameSets(t *testing.T) {
	entries := []ExportEntry{
		one("Row", "weighted", set(9500, 10), set(9500, 10), set(9500, 10)),
		one("Squat", "weighted", set(8500, 5), set(7500, 5), set(6500, 5)),
		one("Fly", "weighted", set(4000, 15), set(4000, 12), set(4000, 12)),
		one("Fly", "weighted", set(4000, 15), set(4500, 12)),
		one("Dip", "bodyweight", set(2500, 8), set(0, 8)),
		one("Assisted Pull Up", "assisted", set(500, 8), set(300, 8)),
		one("Curl", "weighted", set(5250, 12), set(5, 12)),
		one("Curl", "weighted", set(3000, 10), Set{[]Segment{{3000, 10, 0, false}, {2000, 8, 0, false}}}, set(3000, 10)),
		one("Curl", "weighted", Set{[]Segment{{2000, 8, 0, false}, {3000, 10, 0, false}}}, Set{[]Segment{{2000, 8, 0, false}, {3000, 10, 0, false}}}),
	}
	for _, e := range entries {
		var got []Set
		for _, r := range e.Records() {
			p := ParseRow(Row{Date: r[0], Routine: r[1], Name: r[2], Amount: r[3], Weight: r[4], Notes: r[5]})
			if p.Problem != "" || len(p.Members) != 1 {
				t.Fatalf("%v: %+v", r, p)
			}
			got = append(got, p.Members[0].Sets...)
		}
		if !reflect.DeepEqual(got, e.Members[0].Sets) {
			t.Errorf("%s: sets %+v, want %+v", e.Members[0].Name, got, e.Members[0].Sets)
		}
	}
}

func TestExportSuperset(t *testing.T) {
	e := ExportEntry{Date: "2025-03-14", Notes: "felt good", Members: []ExportMember{
		{Name: "Bicep Curl", Tracking: TrackingWeightReps, Load: "weighted", Sets: []Set{set(3000, 12), set(3000, 12), set(3000, 12)}},
		{Name: "Tricep Pushdown", Tracking: TrackingWeightReps, Load: "weighted", Sets: []Set{set(6000, 10), set(6000, 10), set(6000, 10)}},
	}}
	recs := e.Records()
	if len(recs) != 1 || recs[0][2] != "Bicep Curl + Tricep Pushdown" || recs[0][3] != "3x12 ; 3x10" || recs[0][4] != "30 ; 60" || recs[0][5] != "felt good" {
		t.Fatalf("%v", recs)
	}
	p := ParseRow(Row{Name: recs[0][2], Amount: recs[0][3], Weight: recs[0][4]})
	if p.Problem != "" || len(p.Members) != 2 || !reflect.DeepEqual(p.Members[1].Sets, e.Members[1].Sets) {
		t.Fatalf("%+v", p)
	}
	// A member that needs two rows can't share a superset row: each goes on its own.
	e.Members[0].Sets = []Set{set(3000, 12), set(3000, 8)}
	if recs := e.Records(); len(recs) != 3 || recs[0][2] != "Bicep Curl" || recs[2][2] != "Tricep Pushdown" || recs[1][5] != "" {
		t.Fatalf("%v", recs)
	}
	// Members without sets are left out.
	e.Members[0].Sets = nil
	if recs := e.Records(); len(recs) != 1 || recs[0][2] != "Tricep Pushdown" {
		t.Fatalf("%v", recs)
	}
}

func TestCSVWriterHeaderQuotingAndFormulaGuard(t *testing.T) {
	var buf bytes.Buffer
	w, err := NewCSVWriter(&buf)
	if err != nil {
		t.Fatal(err)
	}
	e := one("=SUM(A1)", "weighted", set(9500, 10))
	e.Routine, e.Notes = `Push, "heavy"`, "@home"
	if err := w.Write(e); err != nil {
		t.Fatal(err)
	}
	if err := w.Flush(); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(buf.String()), "\n")
	if lines[0] != "Date,Routine,Name,Amount,Weight,Notes" {
		t.Fatalf("header = %q", lines[0])
	}
	if lines[1] != `2025-03-14,"Push, ""heavy""",'=SUM(A1),1x10,95,'@home` {
		t.Fatalf("row = %q", lines[1])
	}
	tbl, err := ReadCSV(buf.Bytes())
	if err != nil || len(tbl.Rows) != 1 || tbl.Rows[0].Routine != `Push, "heavy"` {
		t.Fatalf("%+v %v", tbl, err)
	}
}
