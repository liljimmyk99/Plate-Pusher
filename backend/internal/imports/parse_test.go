package imports

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"
)

// straight returns n one-segment sets of reps at weight (hundredths of a pound).
func straight(reps int64, weight int64, n int) []Set {
	var out []Set
	for i := 0; i < n; i++ {
		out = append(out, Set{Segments: []Segment{{Weight: weight, Reps: reps}}})
	}
	return out
}

type want struct {
	problem    bool
	members    int
	name       string
	notes      []string
	tracking   string
	style      string
	sets       []Set
	bodyweight bool
	assisted   bool
	blank      bool
}

var grammar = []struct {
	title          string
	name, amt, wgt string
	want           want
}{
	{"sets x reps", "Bench Press", "3x10", "135", want{members: 1, name: "Bench Press", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(10, 13500, 3)}},
	{"unit lb", "Squat", "3x5", "225 lb", want{members: 1, name: "Squat", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(5, 22500, 3)}},
	{"unit lbs and pounds", "Row", "2x8", "95 lbs", want{members: 1, name: "Row", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(8, 9500, 2)}},
	{"decimal weight", "Curl", "3x12", "52.5", want{members: 1, name: "Curl", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(12, 5250, 3)}},
	{"capital X and ×", "Curl", "3×12", "30", want{members: 1, name: "Curl", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(12, 3000, 3)}},
	{"per-set reps", "Fly", "15x12x12", "40", want{members: 1, name: "Fly", tracking: TrackingWeightReps, style: StyleStraight,
		sets: []Set{{[]Segment{{4000, 15, 0, false}}}, {[]Segment{{4000, 12, 0, false}}}, {[]Segment{{4000, 12, 0, false}}}}}},
	{"four per-set reps", "Fly", "15x15x12x12", "40", want{members: 1, name: "Fly", tracking: TrackingWeightReps, style: StyleStraight,
		sets: []Set{{[]Segment{{4000, 15, 0, false}}}, {[]Segment{{4000, 15, 0, false}}}, {[]Segment{{4000, 12, 0, false}}}, {[]Segment{{4000, 12, 0, false}}}}}},
	{"duration", "Plank", "3x60s", "", want{members: 1, name: "Plank", tracking: TrackingDuration, style: StyleStraight,
		sets: []Set{{[]Segment{{0, 0, 60, false}}}, {[]Segment{{0, 0, 60, false}}}, {[]Segment{{0, 0, 60, false}}}}}},
	{"drop set", "Curl", "12>10>8", "40>30>20", want{members: 1, name: "Curl", tracking: TrackingWeightReps, style: StyleDrop,
		sets: []Set{{[]Segment{{4000, 12, 0, false}, {3000, 10, 0, false}, {2000, 8, 0, false}}}}}},
	{"drop set one weight", "Curl", "12>10>8", "30", want{members: 1, name: "Curl", tracking: TrackingWeightReps, style: StyleDrop,
		sets: []Set{{[]Segment{{3000, 12, 0, false}, {3000, 10, 0, false}, {3000, 8, 0, false}}}}}},
	{"rising drop (no direction rule)", "Curl", "8>10", "20>30", want{members: 1, name: "Curl", tracking: TrackingWeightReps, style: StyleDrop,
		sets: []Set{{[]Segment{{2000, 8, 0, false}, {3000, 10, 0, false}}}}}},
	{"two drop sets", "Curl", "2x10>8", "30>20", want{members: 1, name: "Curl", tracking: TrackingWeightReps, style: StyleDrop,
		sets: []Set{{[]Segment{{3000, 10, 0, false}, {2000, 8, 0, false}}}, {[]Segment{{3000, 10, 0, false}, {2000, 8, 0, false}}}}}},
	{"sum with bar", "Bench", "3x8", "25 + bar(25)", want{members: 1, name: "Bench", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(8, 5000, 3)}},
	{"sum", "Bench", "3x8", "45 + 25", want{members: 1, name: "Bench", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(8, 7000, 3)}},
	{"bodyweight", "Pull Up", "3x8", "BW", want{members: 1, name: "Pull Up", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(8, 0, 3), bodyweight: true}},
	{"bodyweight plus", "Dip", "3x8", "BW + 25", want{members: 1, name: "Dip", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(8, 2500, 3), bodyweight: true}},
	{"assist", "Assisted Pull Up", "3x8", "5 pound assist", want{members: 1, name: "Assisted Pull Up", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(8, 500, 3), assisted: true}},
	{"assist first", "Assisted Pull Up", "3x8", "assist 5", want{members: 1, name: "Assisted Pull Up", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(8, 500, 3), assisted: true}},
	{"per-set weights", "Squat", "3x5", "85/75/65", want{members: 1, name: "Squat", tracking: TrackingWeightReps, style: StyleStraight,
		sets: []Set{{[]Segment{{8500, 5, 0, false}}}, {[]Segment{{7500, 5, 0, false}}}, {[]Segment{{6500, 5, 0, false}}}}}},
	{"blank weight", "Push Up", "3x15", "", want{members: 1, name: "Push Up", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(15, 0, 3), blank: true}},
	{"trailing colon", "Bench Press:", "3x10", "135", want{members: 1, name: "Bench Press", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(10, 13500, 3)}},
	{"paren note in name", "Reverse grip lat pull downs (go wide)", "3x10", "100", want{members: 1, name: "Reverse grip lat pull downs", notes: []string{"go wide"}, tracking: TrackingWeightReps, style: StyleStraight, sets: straight(10, 10000, 3)}},
	{"bracket note in name", "Bench dumbbell rows [Each Hand]", "3x10", "50", want{members: 1, name: "Bench dumbbell rows", notes: []string{"Each Hand"}, tracking: TrackingWeightReps, style: StyleStraight, sets: straight(10, 5000, 3)}},
	{"note in amount", "Curl", "3x12 (Slow)", "30", want{members: 1, name: "Curl", notes: []string{"Slow"}, tracking: TrackingWeightReps, style: StyleStraight, sets: straight(12, 3000, 3)}},
	{"superset one value each", "Bicep Curl + Tricep Pushdown", "3x12 ; 3x10", "30 ; 60", want{members: 2, name: "Bicep Curl", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(12, 3000, 3)}},
	{"superset shared values", "Bicep Curl + Tricep Pushdown", "3x12", "30", want{members: 2, name: "Bicep Curl", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(12, 3000, 3)}},
	{"plus inside brackets isn't a superset", "Row [wide + close]", "3x12", "30", want{members: 1, name: "Row", notes: []string{"wide + close"}, tracking: TrackingWeightReps, style: StyleStraight, sets: straight(12, 3000, 3)}},
	{"plus inside weight isn't a superset", "Row", "3x12", "25 + bar(25)", want{members: 1, name: "Row", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(12, 5000, 3)}},
	{"bare bar plus", "Military Press", "3 x 14", "Bar + 5LBS", want{members: 1, name: "Military Press", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(14, 500, 3)}},
	{"bare bar", "Military Press", "3x10", "Bar", want{members: 1, name: "Military Press", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(10, 0, 3)}},
	{"spaced amount and LBS", "Face Pull", "3 x 20", "60 LBS", want{members: 1, name: "Face Pull", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(20, 6000, 3)}},
	{"superset word", "Chest Fly Superset Push Up", "3 x 10", "10 LBS", want{members: 2, name: "Chest Fly", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(10, 1000, 3)}},
	{"superset word lowercase with split values", "Chest Fly superset Push Up", "3x10 ; 3x12", "10 ; BW", want{members: 2, name: "Chest Fly", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(10, 1000, 3)}},
	{"supersets isn't the word", "Supersets Row", "3x12", "30", want{members: 1, name: "Supersets Row", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(12, 3000, 3)}},
	{"superset word in brackets isn't a split", "Row [superset with curls]", "3x12", "30", want{members: 1, name: "Row", notes: []string{"superset with curls"}, tracking: TrackingWeightReps, style: StyleStraight, sets: straight(12, 3000, 3)}},
	{"superset word at the end isn't a split", "Row Superset", "3x12", "30", want{members: 1, name: "Row Superset", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(12, 3000, 3)}},
	// Problem rows.
	{"bad amount", "Row", "lots", "30", want{problem: true}},
	{"single number amount", "Row", "10", "30", want{problem: true}},
	{"bad weight", "Row", "3x10", "heavy", want{problem: true}},
	{"too many weights", "Row", "3x10", "85/75", want{problem: true}},
	{"step weights on straight", "Row", "3x10", "40>30", want{problem: true}},
	{"empty name", "", "3x10", "30", want{problem: true}},
	{"superset count mismatch", "A + B + C", "3x10 ; 3x8", "30", want{problem: true}},
	{"too many decimals", "Row", "3x10", "52.555", want{problem: true}},
	{"zero sets", "Row", "0x10", "30", want{problem: true}},
	{"both bw and assist", "Row", "3x10", "BW assist", want{problem: true}},
}

func TestParseRowGrammar(t *testing.T) {
	for _, tc := range grammar {
		t.Run(tc.title, func(t *testing.T) {
			p := ParseRow(Row{Name: tc.name, Amount: tc.amt, Weight: tc.wgt})
			checkParsed(t, p, tc.want)
		})
	}
}

// checkParsed fails t unless the parsed row p matches w: a problem row without
// members, or the expected number of members with the first one's fields, sets
// and notes as given.
func checkParsed(t *testing.T, p Parsed, w want) {
	t.Helper()
	if w.problem {
		if p.Problem == "" || len(p.Members) != 0 {
			t.Fatalf("want a problem row, got %+v", p)
		}
		return
	}
	if p.Problem != "" {
		t.Fatalf("unexpected problem: %s", p.Problem)
	}
	if len(p.Members) != w.members {
		t.Fatalf("members = %d, want %d", len(p.Members), w.members)
	}
	m := p.Members[0]
	if m.Name != w.name || m.Tracking != w.tracking || m.Style != w.style ||
		m.Bodyweight != w.bodyweight || m.Assisted != w.assisted || m.BlankWeight != w.blank {
		t.Fatalf("member = %+v", m)
	}
	if !reflect.DeepEqual(m.Sets, w.sets) {
		t.Fatalf("sets = %+v, want %+v", m.Sets, w.sets)
	}
	if !reflect.DeepEqual(m.Notes, w.notes) {
		t.Fatalf("notes = %v, want %v", m.Notes, w.notes)
	}
}

func TestSupersetMembersGetTheirOwnValues(t *testing.T) {
	p := ParseRow(Row{Name: "Bicep Curl + Tricep Pushdown", Amount: "3x12 ; 3x10", Weight: "30 ; 60"})
	if len(p.Members) != 2 || !p.Superset() {
		t.Fatalf("%+v", p)
	}
	a, b := p.Members[0], p.Members[1]
	if a.Name != "Bicep Curl" || b.Name != "Tricep Pushdown" {
		t.Fatalf("names %q %q", a.Name, b.Name)
	}
	if !reflect.DeepEqual(a.Sets, straight(12, 3000, 3)) || !reflect.DeepEqual(b.Sets, straight(10, 6000, 3)) {
		t.Fatalf("sets %+v / %+v", a.Sets, b.Sets)
	}
}

func TestSplitSupersetIsOneFunction(t *testing.T) {
	n, a, w, err := SplitSuperset("A + B", "3x10", "30 ; 40")
	if err != nil || len(n) != 2 || a[0] != "3x10" || a[1] != "3x10" || w[0] != "30" || w[1] != "40" {
		t.Fatalf("%v %v %v %v", n, a, w, err)
	}
	if n, _, _, err := SplitSuperset("Plain", "3x10", "30"); err != nil || len(n) != 1 {
		t.Fatalf("%v %v", n, err)
	}
}

func TestParseHundredthsIsExact(t *testing.T) {
	for in, want := range map[string]int64{"135": 13500, "2.5": 250, "0.05": 5, ".5": 50, "52.50": 5250, "10.000": 1000, "0": 0} {
		if got, ok := parseHundredths(in); !ok || got != want {
			t.Errorf("%q = %d,%v want %d", in, got, ok, want)
		}
	}
	for _, in := range []string{"", "a", "1.005", "-5", "1e3", "12345678"} {
		if _, ok := parseHundredths(in); ok {
			t.Errorf("%q accepted", in)
		}
	}
}

func TestParseDate(t *testing.T) {
	for in, want := range map[string]string{"2025-03-14": "2025-03-14", "3/4/2025": "2025-03-04", "12/31/24": "2024-12-31", "2024-2-29": "2024-02-29"} {
		if got, ok := ParseDate(in); !ok || got != want {
			t.Errorf("%q = %q,%v", in, got, ok)
		}
	}
	for _, in := range []string{"", "2025-13-01", "2023-02-29", "yesterday", "14/3/2025"} {
		if _, ok := ParseDate(in); ok {
			t.Errorf("%q accepted", in)
		}
	}
}

// The same grammar rows go through all three readers and parse the same.
func TestReadersGiveTheSameRows(t *testing.T) {
	var recs [][]string
	recs = append(recs, []string{"Date", "Routine", "Name", "Amount", "Weight", "Notes"})
	for _, tc := range grammar {
		recs = append(recs, []string{"2025-03-14", "Pull", tc.name, tc.amt, tc.wgt, "felt good"})
	}

	md := mdTable(recs)
	var cb bytes.Buffer
	w := csv.NewWriter(&cb)
	w.WriteAll(recs)
	f := excelize.NewFile()
	for i, rec := range recs {
		cell, _ := excelize.CoordinatesToCellName(1, i+1)
		f.SetSheetRow("Sheet1", cell, &[]any{rec[0], rec[1], rec[2], rec[3], rec[4], rec[5]})
	}
	var xb bytes.Buffer
	if err := f.Write(&xb); err != nil {
		t.Fatal(err)
	}

	for format, data := range map[string][]byte{FormatMarkdown: []byte(md), FormatCSV: cb.Bytes(), FormatXLSX: xb.Bytes()} {
		t.Run(format, func(t *testing.T) {
			tbl, err := Read(format, data)
			if err != nil {
				t.Fatal(err)
			}
			if !tbl.HasDates || len(tbl.Rows) != len(grammar) {
				t.Fatalf("rows = %d hasDates=%v", len(tbl.Rows), tbl.HasDates)
			}
			for i, tc := range grammar {
				r := tbl.Rows[i]
				if r.Date != "2025-03-14" || r.Routine != "Pull" || r.Notes != "felt good" || r.Raw == "" {
					t.Fatalf("row %d = %+v", i, r)
				}
				checkParsed(t, ParseRow(r), tc.want)
			}
		})
	}
}

// mdTable returns recs as a Markdown table, the first record as its header. Any
// "|" in a cell is escaped.
func mdTable(recs [][]string) string {
	var b strings.Builder
	for i, rec := range recs {
		cells := make([]string, len(rec))
		for j, c := range rec {
			cells[j] = strings.ReplaceAll(c, "|", `\|`)
		}
		fmt.Fprintf(&b, "| %s |\n", strings.Join(cells, " | "))
		if i == 0 {
			b.WriteString("|---|---|---|---|---|---|\n")
		}
	}
	return b.String()
}

func TestMarkdownDatedHeadings(t *testing.T) {
	md := `Some intro text.

# 2025-03-14 Pull

| Name | Amount | Weight |
|---|---|---|
| Row | 3x10 | 100 |
| Curl | 3x12 | 30 |

## 3/16/2025 Legs

| Name | Amount | Weight | Notes |
|:--|--:|---|---|
| Squat | 3x5 | 225 | heavy |
`
	tbl, err := ReadMarkdown([]byte(md))
	if err != nil {
		t.Fatal(err)
	}
	if !tbl.HasDates || len(tbl.Rows) != 3 {
		t.Fatalf("%+v", tbl)
	}
	p := ParseRows(tbl.Rows)
	if p[0].Date != "2025-03-14" || p[0].Routine != "Pull" || p[1].Date != "2025-03-14" {
		t.Fatalf("%+v %+v", p[0], p[1])
	}
	if p[2].Date != "2025-03-16" || p[2].Routine != "Legs" || p[2].Notes[0] != "heavy" {
		t.Fatalf("%+v", p[2])
	}
	if tbl.Rows[0].Line != 7 || !strings.Contains(tbl.Rows[0].Raw, "Row") {
		t.Fatalf("raw/line: %+v", tbl.Rows[0])
	}
}

func TestNoDateColumnMeansOneWorkout(t *testing.T) {
	tbl, err := ReadMarkdown([]byte("| Name | Amount | Weight |\n|---|---|---|\n| Row | 3x10 | 100 |\n"))
	if err != nil || tbl.HasDates || len(tbl.Rows) != 1 {
		t.Fatalf("%+v %v", tbl, err)
	}
}

func TestMissingColumns(t *testing.T) {
	if _, err := ReadMarkdown([]byte("| Foo | Bar |\n|---|---|\n| a | b |\n")); err != ErrNoColumns {
		t.Fatalf("md: %v", err)
	}
	if _, err := ReadCSV([]byte("Foo,Bar\na,b\n")); err != ErrNoColumns {
		t.Fatalf("csv: %v", err)
	}
	if _, err := ReadMarkdown([]byte("no table here")); err != ErrNoColumns {
		t.Fatalf("plain: %v", err)
	}
}

func TestReadersRejectGarbage(t *testing.T) {
	if _, err := ReadXLSX([]byte("not a zip")); err != ErrUnreadable {
		t.Fatalf("xlsx: %v", err)
	}
}

func TestRowCap(t *testing.T) {
	var b strings.Builder
	b.WriteString("Name,Amount,Weight\n")
	for i := 0; i < MaxRows+1; i++ {
		b.WriteString("Row,3x10,100\n")
	}
	if _, err := ReadCSV([]byte(b.String())); err != ErrTooManyRows {
		t.Fatalf("%v", err)
	}
}

func TestCSVBOMAndBlankLines(t *testing.T) {
	tbl, err := ReadCSV([]byte("\xef\xbb\xbfDATE,name,Amount,WEIGHT\n\n3/14/2025,Row,3x10,100\n,,,\n"))
	if err != nil || len(tbl.Rows) != 1 || !tbl.HasDates {
		t.Fatalf("%+v %v", tbl, err)
	}
	if ParseRow(tbl.Rows[0]).Date != "2025-03-14" {
		t.Fatal("date")
	}
}

func TestFormatFor(t *testing.T) {
	for in, want := range map[string]string{"a.md": FormatMarkdown, "A.XLSX": FormatXLSX, "x.csv": FormatCSV} {
		if got, ok := FormatFor(in); !ok || got != want {
			t.Errorf("%s", in)
		}
	}
	if _, ok := FormatFor("a.txt"); ok {
		t.Error("txt")
	}
}

func TestTemplateReadsBackAsTwoValidRows(t *testing.T) {
	data, err := Template()
	if err != nil {
		t.Fatal(err)
	}
	tbl, err := ReadXLSX(data)
	if err != nil || !tbl.HasDates || len(tbl.Rows) != 2 {
		t.Fatalf("%+v %v", tbl, err)
	}
	for _, p := range ParseRows(tbl.Rows) {
		if p.Problem != "" || p.Date != "2025-03-14" {
			t.Fatalf("%+v", p)
		}
	}
	if !ParseRow(tbl.Rows[1]).Superset() {
		t.Fatal("the second example is a superset")
	}
}

func TestFormatHundredths(t *testing.T) {
	for in, want := range map[int64]string{0: "0", 13500: "135", 250: "2.5", 5: "0.05", 1025: "10.25", 10: "0.1", 100: "1"} {
		if got := FormatHundredths(in); got != want {
			t.Errorf("%d = %q, want %q", in, got, want)
		}
	}
}

func TestFailureGrammar(t *testing.T) {
	// f returns a segment at 40 lb marked to failure, with reps reached (0 for
	// none given).
	f := func(reps int64) Segment { return Segment{Weight: 4000, Reps: reps, ToFailure: true} }
	// n returns an ordinary segment of reps at 40 lb.
	n := func(reps int64) Segment { return Segment{Weight: 4000, Reps: reps} }
	for _, c := range []struct {
		amount, tracking, style string
		sets                    []Set
	}{
		{"3xF", "", StyleStraight, []Set{{[]Segment{f(0)}}, {[]Segment{f(0)}}, {[]Segment{f(0)}}}},
		{"2 x Max", "", StyleStraight, []Set{{[]Segment{f(0)}}, {[]Segment{f(0)}}}},
		{"2x8 AMRAP", TrackingWeightReps, StyleStraight, []Set{{[]Segment{f(8)}}, {[]Segment{f(8)}}}},
		{"12x10xFailure", TrackingWeightReps, StyleStraight, []Set{{[]Segment{n(12)}}, {[]Segment{n(10)}}, {[]Segment{f(0)}}}},
		{"12>10>F", TrackingWeightReps, StyleDrop, []Set{{[]Segment{n(12), n(10), f(0)}}}},
		{"1xFs", TrackingDuration, StyleStraight, []Set{{[]Segment{{Weight: 4000, ToFailure: true}}}}},
		{"1x45sF", TrackingDuration, StyleStraight, []Set{{[]Segment{{Weight: 4000, Seconds: 45, ToFailure: true}}}}},
	} {
		p := ParseRow(Row{Name: "Curl", Amount: c.amount, Weight: "40"})
		if p.Problem != "" {
			t.Errorf("%q: %s", c.amount, p.Problem)
			continue
		}
		m := p.Members[0]
		if m.Tracking != c.tracking || m.Style != c.style || !reflect.DeepEqual(m.Sets, c.sets) {
			t.Errorf("%q = %q %q %+v", c.amount, m.Tracking, m.Style, m.Sets)
		}
	}
	for _, bad := range []string{"Fx10", "3x", "3xFF", "F"} {
		if p := ParseRow(Row{Name: "Curl", Amount: bad, Weight: "40"}); p.Problem == "" {
			t.Errorf("%q should be a problem", bad)
		}
	}
	if got := pastedAmount("12x10xMax"); got != "12>10>f" {
		t.Errorf("pasted = %q", got)
	}
}

// Failure sets survive a CSV export and re-import.
func TestFailureExportRoundTrip(t *testing.T) {
	sets := []Set{
		{[]Segment{{Weight: 3000, Reps: 12}}},
		{[]Segment{{Weight: 3000, Reps: 8, ToFailure: true}}},
		{[]Segment{{Weight: 3000, ToFailure: true}}},
		{[]Segment{{Weight: 3000, Reps: 10}, {Weight: 2000, ToFailure: true}}},
	}
	for _, c := range []struct {
		tracking string
		sets     []Set
	}{
		{TrackingWeightReps, sets},
		{TrackingWeightReps, sets[:2]},
		{TrackingWeightReps, []Set{sets[2], sets[2], sets[2]}},
		{TrackingDuration, []Set{{[]Segment{{ToFailure: true}}}, {[]Segment{{Seconds: 45, ToFailure: true}}}, {[]Segment{{Seconds: 45}}}}},
	} {
		var got []Set
		for _, ch := range chunksOf(ExportMember{Name: "Curl", Tracking: c.tracking, Load: "weighted", Sets: c.sets}) {
			p := ParseRow(Row{Name: "Curl", Amount: ch.amount, Weight: ch.weight})
			if p.Problem != "" {
				t.Fatalf("%q: %s", ch.amount, p.Problem)
			}
			got = append(got, p.Members[0].Sets...)
		}
		if !reflect.DeepEqual(got, c.sets) {
			t.Errorf("round trip = %+v, want %+v", got, c.sets)
		}
	}
}
