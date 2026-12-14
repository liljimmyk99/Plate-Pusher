package imports

import (
	"errors"
	"reflect"
	"testing"
)

// A table copied from Notes: a title line, then tab-separated cells.
const notesPaste = "Push Hybrid 3/12\n" +
	"Name\tAmount\tWeight\n" +
	"Cable Raise\t15x12x10\t10\n" +
	"Incline Press\t3 x 14\t35\n" +
	"Face Pull\t3 x 20\t60 LBS\n" +
	"Military Press\t3 x 14\tBar + 5LBS\n" +
	"Chest Fly Superset Push Up\t3 x 10\t10 LBS\t\n"

func TestReadPastedNotesTable(t *testing.T) {
	tbl, err := ReadPasted(notesPaste)
	if err != nil {
		t.Fatal(err)
	}
	if tbl.HasDates || tbl.DateHint != "03-12" || tbl.RoutineHint != "Push Hybrid" || tbl.Format != FormatMarkdown {
		t.Fatalf("table = %+v", tbl)
	}
	if len(tbl.Rows) != 5 {
		t.Fatalf("rows = %d", len(tbl.Rows))
	}
	if r := tbl.Rows[0]; r.Line != 3 || r.Raw != "Cable Raise | 15x12x10 | 10" || r.Amount != "15>12>10" {
		t.Fatalf("row 0 = %+v", r)
	}
	ps := ParseRows(tbl.Rows)
	checkParsed(t, ps[0], want{members: 1, name: "Cable Raise", tracking: TrackingWeightReps, style: StyleDrop,
		sets: []Set{{[]Segment{{1000, 15, 0, false}, {1000, 12, 0, false}, {1000, 10, 0, false}}}}})
	checkParsed(t, ps[1], want{members: 1, name: "Incline Press", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(14, 3500, 3)})
	checkParsed(t, ps[2], want{members: 1, name: "Face Pull", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(20, 6000, 3)})
	checkParsed(t, ps[3], want{members: 1, name: "Military Press", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(14, 500, 3)})
	checkParsed(t, ps[4], want{members: 2, name: "Chest Fly", tracking: TrackingWeightReps, style: StyleStraight, sets: straight(10, 1000, 3)})
}

// In a file, 15x12x10 keeps its per-set meaning; only pasted text reads it as a drop.
func TestPerSetRepsStayPerSetInFiles(t *testing.T) {
	md := "| Name | Amount | Weight |\n|---|---|---|\n| Cable Raise | 15x12x10 | 10 |\n"
	tbl, err := ReadMarkdown([]byte(md))
	if err != nil {
		t.Fatal(err)
	}
	if p := ParseRow(tbl.Rows[0]); p.Members[0].Style != StyleStraight || len(p.Members[0].Sets) != 3 {
		t.Fatalf("%+v", p)
	}
	pasted, err := ReadPasted(md)
	if err != nil {
		t.Fatal(err)
	}
	if p := ParseRow(pasted.Rows[0]); p.Members[0].Style != StyleDrop || len(p.Members[0].Sets) != 1 {
		t.Fatalf("%+v", p)
	}
}

func TestPastedAmount(t *testing.T) {
	for in, out := range map[string]string{
		"15x12x10":        "15>12>10",
		"15 x 12 x 10":    "15>12>10",
		"15×12×10 (Slow)": "15>12>10 (Slow)",
		"3 x 14":          "3 x 14",
		"3x60s":           "3x60s",
		"12>10>8":         "12>10>8",
	} {
		if got := pastedAmount(in); got != out {
			t.Errorf("pastedAmount(%q) = %q, want %q", in, got, out)
		}
	}
}

func TestReadPastedTitles(t *testing.T) {
	cases := []struct {
		title, hint, routine string
		hasDates             bool
	}{
		{"Push Hybrid 3/12", "03-12", "Push Hybrid", false},
		{"Upper/Lower 12/1", "12-01", "Upper/Lower", false},
		{"# Pull - 2/29", "02-29", "Pull", false},
		{"Legs 13/40", "", "Legs 13/40", false},
		{"Legs", "", "Legs", false},
		{"Pull 3/12/2025", "", "", true},
		{"2025-03-14 Pull", "", "", true},
	}
	for _, c := range cases {
		tbl, err := ReadPasted(c.title + "\nName\tAmount\tWeight\nRow\t3x10\t30\n")
		if err != nil {
			t.Fatal(err)
		}
		if tbl.DateHint != c.hint || tbl.RoutineHint != c.routine || tbl.HasDates != c.hasDates {
			t.Errorf("%q: %+v", c.title, tbl)
		}
		if c.hasDates && tbl.Rows[0].Date == "" {
			t.Errorf("%q: row has no date", c.title)
		}
	}
}

func TestReadPastedDatedTitlesSplitWorkouts(t *testing.T) {
	text := "Pull 3/12/2025\nName\tAmount\tWeight\nRow\t3x10\t30\n\nPush 3/14/2025\nName\tAmount\tWeight\nBench\t3x8\t135\n"
	tbl, err := ReadPasted(text)
	if err != nil {
		t.Fatal(err)
	}
	got := [][2]string{{tbl.Rows[0].Date, tbl.Rows[0].Routine}, {tbl.Rows[1].Date, tbl.Rows[1].Routine}}
	if !reflect.DeepEqual(got, [][2]string{{"3/12/2025", "Pull"}, {"3/14/2025", "Push"}}) {
		t.Fatalf("%v", got)
	}
}

func TestReadPastedPipeTableAndCRLF(t *testing.T) {
	text := "Pull 3/12\r\n\r\n| Name | Amount | Weight |\r\n|---|---|---|\r\n| Row | 3x10 | 30 |\r\n"
	tbl, err := ReadPasted(text)
	if err != nil {
		t.Fatal(err)
	}
	if len(tbl.Rows) != 1 || tbl.Rows[0].Name != "Row" || tbl.DateHint != "03-12" {
		t.Fatalf("%+v", tbl)
	}
}

func TestReadPastedErrors(t *testing.T) {
	if _, err := ReadPasted("  \n\t\n"); !errors.Is(err, ErrEmptyText) {
		t.Fatalf("empty: %v", err)
	}
	if _, err := ReadPasted("Just some notes\nRow\t3x10\t30\n"); !errors.Is(err, ErrNoColumns) {
		t.Fatalf("no header: %v", err)
	}
}
