package imports

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// ErrEmptyText means the pasted text holds nothing.
var ErrEmptyText = fmt.Errorf("the pasted text is empty")

var (
	// reYearless finds an M/D date with no year ("3/12"), not part of a
	// longer date or a number list.
	reYearless = regexp.MustCompile(`(^|[^\d/])(\d{1,2})/(\d{1,2})($|[^\d/])`)
	// rePerSetReps is an Amount of three or more x-separated numbers.
	rePerSetReps = regexp.MustCompile(`^` + countPattern + `(?:x` + countPattern + `){2,}$`)
)

// ReadPasted reads text pasted into the Import page: a table copied from Notes
// (tab-separated cells) or a Markdown pipe table, with the usual columns (root
// AGENTS.md §10, Import format). Any other line is a title: a full date in it
// dates the rows that follow, like a dated Markdown heading; a date with no
// year becomes DateHint, the rest of the title RoutineHint, and the paste
// stays one workout dated at review. In pasted text an Amount of three or more
// x-separated numbers ("15x12x10") is one drop set. It returns the table, or
// ErrEmptyText, ErrNoColumns or ErrTooManyRows.
func ReadPasted(text string) (Table, error) {
	t := Table{Format: FormatMarkdown, Pasted: true}
	text = strings.TrimPrefix(text, "\ufeff")
	if strings.TrimSpace(text) == "" {
		return Table{}, ErrEmptyText
	}
	var (
		h         header
		found     bool
		inTable   bool
		headDate  string
		headRout  string
		hintTaken bool
	)
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	for i, text := range lines {
		line := i + 1
		if len(text) > maxMarkdownLine {
			text = text[:maxMarkdownLine]
		}
		trimmed := strings.TrimSpace(text)
		var cells []string
		switch {
		case trimmed == "":
			inTable = false
			continue
		case strings.HasPrefix(trimmed, "|"):
			cells = splitPipes(trimmed)
			if isSeparator(cells) {
				continue
			}
		case strings.Contains(text, "\t"):
			cells = trimAll(strings.Split(strings.TrimRight(text, "\r"), "\t"))
		default:
			// A title line (a Markdown heading's #s are dropped).
			title := trimmed
			if m := reHeading.FindStringSubmatch(text); m != nil {
				title = m[1]
			}
			inTable = false
			headDate, headRout = "", ""
			if loc := reDateToken.FindStringIndex(title); loc != nil {
				headDate = title[loc[0]:loc[1]]
				headRout = trimTitle(title[:loc[0]] + " " + title[loc[1]:])
				t.HasDates = true
			} else if !hintTaken {
				hintTaken = true
				if hint, rest, ok := yearless(title); ok {
					t.DateHint, t.RoutineHint = hint, trimTitle(rest)
				} else {
					t.RoutineHint = trimTitle(title)
				}
			}
			continue
		}
		if hh, ok := findHeader(cells); ok {
			h, found, inTable = hh, true, true
			if h.date >= 0 {
				t.HasDates = true
			}
			continue
		}
		if !inTable || blank(cells) {
			continue
		}
		if len(t.Rows) >= MaxRows {
			return Table{}, ErrTooManyRows
		}
		r := h.row(line, strings.Join(trimAll(cells), " | "), cells)
		r.Amount = pastedAmount(r.Amount)
		if r.Date == "" {
			r.Date = headDate
		}
		if r.Routine == "" {
			r.Routine = headRout
		}
		t.Rows = append(t.Rows, r)
	}
	if !found {
		return Table{}, ErrNoColumns
	}
	if t.HasDates {
		// Dated titles or a Date column: the hints aren't asked for.
		t.DateHint, t.RoutineHint = "", ""
	}
	return t, nil
}

// trimTitle returns the title s without the spaces, dashes and colons a
// removed date leaves around it.
func trimTitle(s string) string {
	return strings.TrimSpace(strings.Trim(reSpaces.ReplaceAllString(s, " "), " -–—:"))
}

// yearless finds an M/D date with no year in a title and returns it as MM-DD
// with the rest of the title.
func yearless(title string) (hint, rest string, ok bool) {
	m := reYearless.FindStringSubmatchIndex(title)
	if m == nil {
		return "", title, false
	}
	mo, _ := strconv.Atoi(title[m[4]:m[5]])
	d, _ := strconv.Atoi(title[m[6]:m[7]])
	if mo < 1 || mo > 12 || d < 1 || d > daysIn(2000, mo) { // 2000: a leap year, so 2/29 is allowed
		return "", title, false
	}
	return fmt.Sprintf("%02d-%02d", mo, d), title[:m[4]] + " " + title[m[7]:], true
}

// pastedAmount returns the Amount a with per-set reps ("15x12x10") rewritten
// as a drop ("15>12>10"), which is what three or more numbers mean in pasted
// text. Notes in ( ) are kept.
func pastedAmount(a string) string {
	s, _ := extractNotes(a)
	s = normalizeAmount(s)
	if !rePerSetReps.MatchString(s) {
		return a
	}
	drop := strings.ReplaceAll(s, "x", ">")
	if _, notes := extractNotes(a); len(notes) > 0 {
		for _, n := range notes {
			drop += " (" + n + ")"
		}
	}
	return drop
}
