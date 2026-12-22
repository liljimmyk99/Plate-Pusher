package imports

import (
	"encoding/csv"
	"io"
	"strconv"
	"strings"
)

// The CSV export writes the import columns (Columns) in the same Amount/Weight
// grammar the parser reads, so an exported file imports back in. Weights are
// exact decimal pounds written from hundredths with integer maths.

// ExportMember is one exercise of an exported entry with the sets as logged.
type ExportMember struct {
	Name     string
	Tracking string // weight_reps | duration
	Load     string // weighted | bodyweight | assisted
	Sets     []Set
}

// ExportEntry is one workout entry: an exercise, or the members of a superset.
type ExportEntry struct {
	Date    string
	Routine string
	Notes   string
	Members []ExportMember
}

// FormatHundredths returns h, hundredths of a pound, as decimal pounds: 13500
// → "135", 250 → "2.5", 5 → "0.05".
func FormatHundredths(h int64) string {
	whole, frac := h/100, h%100
	if frac == 0 {
		return strconv.FormatInt(whole, 10)
	}
	f := strconv.FormatInt(frac+100, 10)[1:] // two digits, zero padded
	return strconv.FormatInt(whole, 10) + "." + strings.TrimRight(f, "0")
}

// formatWeights returns the weights ws joined by sep ("/" per set, ">" per
// step), written for the exercise's load: plain, BW / BW + N, or "N pound
// assist".
func formatWeights(ws []int64, sep, load string) string {
	parts := make([]string, len(ws))
	for i, w := range ws {
		switch {
		case load == "bodyweight" && w == 0:
			parts[i] = "BW"
		case load == "bodyweight":
			parts[i] = "BW + " + FormatHundredths(w)
		default:
			parts[i] = FormatHundredths(w)
		}
	}
	out := strings.Join(parts, sep)
	if load == "assisted" {
		out += " pound assist"
	}
	return out
}

// chunk is one Amount and Weight that the grammar can say in a single row.
type chunk struct{ amount, weight string }

// allSame reports whether every value in xs is equal; an empty list is.
func allSame[T comparable](xs []T) bool {
	for _, x := range xs {
		if x != xs[0] {
			return false
		}
	}
	return true
}

// sameSegments reports whether the sets a and b have the same segments.
func sameSegments(a, b Set) bool {
	if len(a.Segments) != len(b.Segments) {
		return false
	}
	for i := range a.Segments {
		if a.Segments[i] != b.Segments[i] {
			return false
		}
	}
	return true
}

// itoa returns n in decimal.
func itoa(n int64) string { return strconv.FormatInt(n, 10) }

// repsText returns the count of the segment g: "10", "F" or "8F".
func repsText(g Segment) string {
	switch {
	case !g.ToFailure:
		return itoa(g.Reps)
	case g.Reps == 0:
		return "F"
	}
	return itoa(g.Reps) + "F"
}

// holdText returns the count of the timed segment g: "60s", "Fs" or "45sF".
func holdText(g Segment) string {
	switch {
	case !g.ToFailure:
		return itoa(g.Seconds) + "s"
	case g.Seconds == 0:
		return "Fs"
	}
	return itoa(g.Seconds) + "sF"
}

// perSetWeight returns the weights ws, one per set, for this load: one weight
// for every set when they match, else one per set.
func perSetWeight(ws []int64, load string) string {
	if allSame(ws) {
		return formatWeights(ws[:1], "/", load)
	}
	return formatWeights(ws, "/", load)
}

// chunksOf splits the sets of the member m into runs the grammar can write
// exactly, and returns the Amount and Weight of each.
func chunksOf(m ExportMember) []chunk {
	var out []chunk
	sets := m.Sets
	for i := 0; i < len(sets); {
		s := sets[i]
		j := i + 1
		switch {
		case len(s.Segments) > 1:
			// Several segments: a drop. Consecutive identical sets are one row.
			for j < len(sets) && sameSegments(sets[j], s) {
				j++
			}
			reps := make([]string, len(s.Segments))
			ws := make([]int64, len(s.Segments))
			for k, g := range s.Segments {
				reps[k], ws[k] = repsText(g), g.Weight
			}
			amount := strings.Join(reps, ">")
			if n := j - i; n > 1 {
				amount = itoa(int64(n)) + "x" + amount
			}
			out = append(out, chunk{amount, formatWeights(ws, ">", m.Load)})
		case m.Tracking == TrackingDuration:
			for j < len(sets) && len(sets[j].Segments) == 1 && holdText(sets[j].Segments[0]) == holdText(s.Segments[0]) {
				j++
			}
			ws := make([]int64, j-i)
			for k := range ws {
				ws[k] = sets[i+k].Segments[0].Weight
			}
			out = append(out, chunk{itoa(int64(j-i)) + "x" + holdText(s.Segments[0]), perSetWeight(ws, m.Load)})
		default:
			for j < len(sets) && len(sets[j].Segments) == 1 {
				j++
			}
			run := sets[i:j]
			reps := make([]string, len(run))
			ws := make([]int64, len(run))
			for k, r := range run {
				reps[k], ws[k] = repsText(r.Segments[0]), r.Segments[0].Weight
			}
			switch {
			case len(run) == 2 && reps[0] != reps[1]:
				// "15x12" would read as 15 sets of 12, so write two one-set rows.
				for k := range run {
					out = append(out, chunk{"1x" + reps[k], formatWeights(ws[k:k+1], "/", m.Load)})
				}
			case allSame(reps):
				out = append(out, chunk{itoa(int64(len(run))) + "x" + reps[0], perSetWeight(ws, m.Load)})
			default:
				out = append(out, chunk{strings.Join(reps, "x"), perSetWeight(ws, m.Load)})
			}
		}
		i = j
	}
	return out
}

// safeCell returns s so that a spreadsheet won't run it as a formula: a cell
// starting with = + - @ (or a tab or return) gets a leading apostrophe.
func safeCell(s string) string {
	if s != "" && strings.ContainsRune("=+-@\t\r", rune(s[0])) {
		return "'" + s
	}
	return s
}

// Records returns the CSV records (in Columns order) for one entry. An
// ordinary entry is one record; a superset is one record with ` + ` and ` ; `
// (SplitSuperset's notation); anything the grammar can't say in one record
// becomes several.
func (e ExportEntry) Records() [][]string {
	var members []ExportMember
	for _, m := range e.Members {
		if len(m.Sets) > 0 {
			members = append(members, m)
		}
	}
	rec := func(name, amount, weight string, first bool) []string {
		notes := ""
		if first {
			notes = safeCell(e.Notes)
		}
		return []string{e.Date, safeCell(e.Routine), safeCell(name), amount, weight, notes}
	}
	var out [][]string
	if len(members) > 1 {
		names := make([]string, len(members))
		amounts := make([]string, len(members))
		weights := make([]string, len(members))
		single := true
		for i, m := range members {
			cs := chunksOf(m)
			if len(cs) != 1 {
				single = false
				break
			}
			names[i], amounts[i], weights[i] = m.Name, cs[0].amount, cs[0].weight
		}
		if single {
			return [][]string{rec(strings.Join(names, " + "), strings.Join(amounts, " ; "), strings.Join(weights, " ; "), true)}
		}
	}
	for _, m := range members {
		for _, c := range chunksOf(m) {
			out = append(out, rec(m.Name, c.amount, c.weight, len(out) == 0))
		}
	}
	return out
}

// CSVWriter writes the export file.
type CSVWriter struct{ w *csv.Writer }

// NewCSVWriter writes the header row to out and returns a writer for entries,
// or the write's error.
func NewCSVWriter(out io.Writer) (*CSVWriter, error) {
	w := csv.NewWriter(out)
	if err := w.Write(Columns); err != nil {
		return nil, err
	}
	return &CSVWriter{w: w}, nil
}

// Write adds the records of the entry e. It returns the first write error.
func (c *CSVWriter) Write(e ExportEntry) error {
	for _, r := range e.Records() {
		if err := c.w.Write(r); err != nil {
			return err
		}
	}
	return nil
}

// Flush writes buffered data and reports any error.
func (c *CSVWriter) Flush() error {
	c.w.Flush()
	return c.w.Error()
}
