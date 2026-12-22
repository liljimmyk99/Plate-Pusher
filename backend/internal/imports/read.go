package imports

import (
	"archive/zip"
	"bufio"
	"bytes"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"

	"github.com/xuri/excelize/v2"
)

// Formats an import file can have (the `imports.format` values).
const (
	FormatMarkdown = "markdown"
	FormatXLSX     = "xlsx"
	FormatCSV      = "csv"
)

// Limits on what a file may hold, on top of the API's upload cap.
const (
	MaxRows         = 5000
	maxUnzip        = 32 << 20 // uncompressed bytes of the whole .xlsx
	maxUnzipXML     = 16 << 20 // uncompressed bytes of one XML part
	maxCellRunes    = 500
	maxMarkdownLine = 4096
)

// ErrNoColumns means the header lacks Name, Amount or Weight.
var ErrNoColumns = errors.New("the file needs Name, Amount and Weight columns")

// ErrTooManyRows means the file has more than MaxRows data rows.
var ErrTooManyRows = fmt.Errorf("the file has more than %d rows", MaxRows)

// ErrUnreadable means the file couldn't be read as its format.
var ErrUnreadable = errors.New("the file couldn't be read")

// Table is what a reader yields.
type Table struct {
	Format string
	Rows   []Row
	// HasDates: every row can carry its own date (a Date column, or dated
	// headings in a Markdown file). When false the whole file is one workout
	// and the review asks for its date.
	HasDates bool
	// DateHint (MM-DD) and RoutineHint: pasted text only, from a title line
	// whose date has no year. Review prefills the date and routine with them.
	DateHint    string
	RoutineHint string
	// Pasted: the rows came from pasted text, where an Amount of three or
	// more x-separated numbers is one drop set (see ReadPasted).
	Pasted bool
}

// FormatFor returns the format the file name's extension stands for, or false
// for any other.
func FormatFor(name string) (string, bool) {
	n := strings.ToLower(name)
	switch {
	case strings.HasSuffix(n, ".md"), strings.HasSuffix(n, ".markdown"):
		return FormatMarkdown, true
	case strings.HasSuffix(n, ".xlsx"):
		return FormatXLSX, true
	case strings.HasSuffix(n, ".csv"):
		return FormatCSV, true
	}
	return "", false
}

// Read returns the table in data, read as the given format, or ErrUnreadable,
// ErrNoColumns or ErrTooManyRows.
func Read(format string, data []byte) (Table, error) {
	switch format {
	case FormatMarkdown:
		return ReadMarkdown(data)
	case FormatXLSX:
		return ReadXLSX(data)
	case FormatCSV:
		return ReadCSV(data)
	}
	return Table{}, ErrUnreadable
}

// header maps the optional and required columns to cell positions.
type header struct {
	date, routine, name, amount, weight, notes int
}

// findHeader returns the header when cells name Name, Amount and Weight.
func findHeader(cells []string) (header, bool) {
	h := header{-1, -1, -1, -1, -1, -1}
	for i, c := range cells {
		switch strings.ToLower(strings.TrimSpace(c)) {
		case "date":
			h.date = i
		case "routine":
			h.routine = i
		case "name", "exercise":
			h.name = i
		case "amount":
			h.amount = i
		case "weight":
			h.weight = i
		case "notes", "note":
			h.notes = i
		}
	}
	return h, h.name >= 0 && h.amount >= 0 && h.weight >= 0
}

// cell returns the one of cells at index i, trimmed and clipped, or "" when
// the column is missing (i is -1) or the row is too short.
func (h header) cell(cells []string, i int) string {
	if i < 0 || i >= len(cells) {
		return ""
	}
	return strings.TrimSpace(clip(cells[i]))
}

// clip returns s cut to maxCellRunes characters.
func clip(s string) string {
	if r := []rune(s); len(r) > maxCellRunes {
		return string(r[:maxCellRunes])
	}
	return s
}

// row returns the row on this line of the file from its cells, using the
// columns the header found. raw is the line as shown in review.
func (h header) row(line int, raw string, cells []string) Row {
	return Row{
		Line: line, Raw: raw,
		Date: h.cell(cells, h.date), Routine: h.cell(cells, h.routine),
		Name: h.cell(cells, h.name), Amount: h.cell(cells, h.amount),
		Weight: h.cell(cells, h.weight), Notes: h.cell(cells, h.notes),
	}
}

// blank reports whether all of cells are empty.
func blank(cells []string) bool {
	for _, c := range cells {
		if strings.TrimSpace(c) != "" {
			return false
		}
	}
	return true
}

// fromRecords returns the Table in recs, a grid read from a file of this
// format (csv, xlsx): the first row that names the required columns is the
// header. It returns ErrNoColumns without one, or ErrTooManyRows.
func fromRecords(format string, recs [][]string) (Table, error) {
	t := Table{Format: format}
	var h header
	found := false
	for i, cells := range recs {
		if !found {
			if hh, ok := findHeader(cells); ok {
				h, found = hh, true
				t.HasDates = h.date >= 0
			}
			continue
		}
		if blank(cells) {
			continue
		}
		if len(t.Rows) >= MaxRows {
			return Table{}, ErrTooManyRows
		}
		t.Rows = append(t.Rows, h.row(i+1, strings.Join(trimAll(cells), " | "), cells))
	}
	if !found {
		return Table{}, ErrNoColumns
	}
	return t, nil
}

// trimAll returns cells trimmed and clipped, without the empty ones at the
// end.
func trimAll(cells []string) []string {
	out := make([]string, len(cells))
	for i, c := range cells {
		out[i] = strings.TrimSpace(clip(c))
	}
	// Drop trailing empty cells from the raw line.
	for len(out) > 0 && out[len(out)-1] == "" {
		out = out[:len(out)-1]
	}
	return out
}

// ReadCSV returns the table in data, a .csv file (the first row with the
// required columns is the header), or ErrUnreadable, ErrNoColumns or
// ErrTooManyRows.
func ReadCSV(data []byte) (Table, error) {
	data = bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))
	r := csv.NewReader(bytes.NewReader(data))
	r.FieldsPerRecord = -1
	r.LazyQuotes = true
	var recs [][]string
	for {
		rec, err := r.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return Table{}, ErrUnreadable
		}
		recs = append(recs, rec)
		if len(recs) > MaxRows+50 {
			return Table{}, ErrTooManyRows
		}
	}
	return fromRecords(FormatCSV, recs)
}

// ReadXLSX returns the table in the first sheet of data, an .xlsx file, or
// ErrUnreadable, ErrNoColumns or ErrTooManyRows. Zip bombs are refused by size
// limits on the uncompressed content.
func ReadXLSX(data []byte) (Table, error) {
	if err := checkZip(data); err != nil {
		return Table{}, err
	}
	f, err := excelize.OpenReader(bytes.NewReader(data), excelize.Options{
		UnzipSizeLimit: maxUnzip, UnzipXMLSizeLimit: maxUnzipXML,
	})
	if err != nil {
		return Table{}, ErrUnreadable
	}
	defer f.Close()
	sheets := f.GetSheetList()
	if len(sheets) == 0 {
		return Table{}, ErrUnreadable
	}
	recs, err := f.GetRows(sheets[0])
	if err != nil {
		return Table{}, ErrUnreadable
	}
	if len(recs) > MaxRows+50 {
		return Table{}, ErrTooManyRows
	}
	return fromRecords(FormatXLSX, recs)
}

// checkZip returns ErrUnreadable when data isn't a zip archive or its declared
// uncompressed size is too large, before anything is inflated.
func checkZip(data []byte) error {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return ErrUnreadable
	}
	var total uint64
	for _, f := range zr.File {
		total += f.UncompressedSize64
		if f.UncompressedSize64 > maxUnzipXML*2 || total > maxUnzip*2 {
			return ErrUnreadable
		}
	}
	return nil
}

var (
	reHeading   = regexp.MustCompile(`^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$`)
	reDateToken = regexp.MustCompile(`\d{4}-\d{1,2}-\d{1,2}|\d{1,2}/\d{1,2}/\d{2,4}`)
	reSepCell   = regexp.MustCompile(`^:?-{1,}:?$`)
)

// ReadMarkdown returns the rows of the pipe tables in data. A heading with a
// date ("# 2025-03-14 Pull") gives the date, and the rest of the heading the
// routine, to the table rows that follow it, unless the table has a Date
// column. It returns ErrUnreadable, ErrNoColumns or ErrTooManyRows.
func ReadMarkdown(data []byte) (Table, error) {
	t := Table{Format: FormatMarkdown}
	sc := bufio.NewScanner(bytes.NewReader(data))
	sc.Buffer(make([]byte, 0, 64*1024), maxMarkdownLine*4)
	var (
		h        header
		inTable  bool
		headDate string
		headRout string
		line     int
	)
	for sc.Scan() {
		line++
		text := sc.Text()
		if len(text) > maxMarkdownLine {
			text = text[:maxMarkdownLine]
		}
		if m := reHeading.FindStringSubmatch(text); m != nil {
			inTable = false
			headDate, headRout = "", ""
			if loc := reDateToken.FindStringIndex(m[1]); loc != nil {
				headDate = m[1][loc[0]:loc[1]]
				headRout = strings.TrimSpace(strings.Trim(m[1][:loc[0]]+" "+m[1][loc[1]:], " -–—:"))
				t.HasDates = true
			}
			continue
		}
		trimmed := strings.TrimSpace(text)
		if !strings.HasPrefix(trimmed, "|") {
			if trimmed == "" {
				inTable = false
			}
			continue
		}
		cells := splitPipes(trimmed)
		if isSeparator(cells) {
			continue
		}
		if hh, ok := findHeader(cells); ok {
			h, inTable = hh, true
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
		r := h.row(line, trimmed, cells)
		if r.Date == "" {
			r.Date = headDate
		}
		if r.Routine == "" {
			r.Routine = headRout
		}
		t.Rows = append(t.Rows, r)
	}
	if err := sc.Err(); err != nil {
		return Table{}, ErrUnreadable
	}
	if len(t.Rows) == 0 && !inTable && line > 0 {
		// A file with no recognisable header at all.
		if _, ok := firstHeader(data); !ok {
			return Table{}, ErrNoColumns
		}
	}
	return t, nil
}

// firstHeader returns the first table line in data that names the required
// columns, or false when there is none.
func firstHeader(data []byte) (header, bool) {
	for _, l := range strings.Split(string(data), "\n") {
		l = strings.TrimSpace(l)
		if strings.HasPrefix(l, "|") && !isSeparator(splitPipes(l)) {
			if h, ok := findHeader(splitPipes(l)); ok {
				return h, true
			}
		}
	}
	return header{}, false
}

// splitPipes returns the cells of line, a table line, honouring \| escapes.
func splitPipes(line string) []string {
	line = strings.TrimSpace(line)
	line = strings.TrimPrefix(line, "|")
	line = strings.TrimSuffix(line, "|")
	var cells []string
	var cur strings.Builder
	for i := 0; i < len(line); i++ {
		if line[i] == '\\' && i+1 < len(line) && line[i+1] == '|' {
			cur.WriteByte('|')
			i++
			continue
		}
		if line[i] == '|' {
			cells = append(cells, strings.TrimSpace(cur.String()))
			cur.Reset()
			continue
		}
		cur.WriteByte(line[i])
	}
	return append(cells, strings.TrimSpace(cur.String()))
}

// isSeparator reports whether cells are the dashes line under a table header.
func isSeparator(cells []string) bool {
	if len(cells) == 0 {
		return false
	}
	for _, c := range cells {
		if !reSepCell.MatchString(strings.TrimSpace(c)) {
			return false
		}
	}
	return true
}
