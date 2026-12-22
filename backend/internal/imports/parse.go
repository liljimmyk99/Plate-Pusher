// Package imports reads workout files (Markdown tables, .xlsx and .csv) and
// writes the CSV export. The readers yield rows of Date? · Routine? · Name ·
// Amount · Weight · Notes?; one shared row parser turns each into sets (root
// AGENTS.md §10, "Import format"). Nothing here touches the database, and no
// file content is ever logged.
package imports

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// Tracking and style values, matching the schema.
const (
	TrackingWeightReps = "weight_reps"
	TrackingDuration   = "duration"
	StyleStraight      = "straight"
	StyleDrop          = "drop"
)

// Limits that match the schema's checks.
const (
	maxSets    = 99
	maxReps    = 999
	maxSteps   = 10
	maxSeconds = 86_400
	maxWeight  = 1_000_000 // 10,000 lb in hundredths
	maxName    = 80
)

// Row is one line of a file, before parsing. Raw is the line as it was read,
// shown next to the parsed result in review.
type Row struct {
	Line    int
	Raw     string
	Date    string
	Routine string
	Name    string
	Amount  string
	Weight  string
	Notes   string
}

// Segment is one part of a set: a weight (hundredths of a pound, exact) with
// reps, or with seconds for a duration set. ToFailure marks a count done until
// no more were possible; its Reps or Seconds is 0 when it wasn't written down.
type Segment struct {
	Weight    int64
	Reps      int64
	Seconds   int64
	ToFailure bool `json:",omitempty"`
}

// Set is one logged set; a drop set has several segments.
type Set struct {
	Segments []Segment
}

// Member is one exercise of a row: the only member of an ordinary row, or one
// part of a superset row.
type Member struct {
	Name  string
	Notes []string
	// Tracking is empty when the Amount can't say (a bare "3xF"): the matched
	// exercise's tracking applies.
	Tracking string
	Style    string
	Sets     []Set
	// Bodyweight: the weight said BW (or BW + N); weights are added weight.
	Bodyweight bool
	// Assisted: the weight said "N pound assist"; weights are assistance.
	Assisted bool
	// BlankWeight: the weight cell was empty on a weight × reps row. That is
	// BW on a bodyweight exercise and a problem row on any other.
	BlankWeight bool
}

// Parsed is a row after parsing. Problem is set (and Members empty) for a row
// the grammar can't read; the raw line stays in Row.
type Parsed struct {
	Row     Row
	Date    string // YYYY-MM-DD, empty when the row has none
	Routine string
	Notes   []string
	Members []Member
	Problem string
	// Edited: the row's cells were changed during review.
	Edited bool `json:",omitempty"`
	// Skipped: left out of the import during review.
	Skipped bool `json:",omitempty"`
	// Original holds the file's cells once a row has been edited.
	Original *Row `json:",omitempty"`
}

// Superset reports whether the row is a superset row.
func (p Parsed) Superset() bool { return len(p.Members) > 1 }

// ParseRows parses every one of rows and returns the results in the same
// order.
func ParseRows(rows []Row) []Parsed {
	out := make([]Parsed, len(rows))
	for i, r := range rows {
		out[i] = ParseRow(r)
	}
	return out
}

// ParseEdited returns r, a row whose cells were changed during review, parsed
// with the grammar of the text it came from: pasted text still reads an Amount
// of three or more x-separated numbers as one drop set. Cells are trimmed and
// clipped like a reader's.
func ParseEdited(r Row, pasted bool) Parsed {
	for _, c := range []*string{&r.Date, &r.Routine, &r.Name, &r.Amount, &r.Weight, &r.Notes} {
		*c = strings.TrimSpace(clip(*c))
	}
	if pasted {
		r.Amount = pastedAmount(r.Amount)
	}
	p := ParseRow(r)
	p.Edited = true
	return p
}

// ParseRow parses the row r. A row that can't be read is returned with its
// Problem set and no members.
func ParseRow(r Row) Parsed {
	p := Parsed{Row: r, Routine: strings.TrimSpace(r.Routine)}
	fail := func(format string, a ...any) Parsed {
		p.Members = nil
		p.Problem = fmt.Sprintf(format, a...)
		return p
	}
	if d := strings.TrimSpace(r.Date); d != "" {
		nd, ok := ParseDate(d)
		if !ok {
			return fail("The date %q isn't YYYY-MM-DD or M/D/YYYY.", d)
		}
		p.Date = nd
	}
	if n := strings.TrimSpace(r.Notes); n != "" {
		p.Notes = append(p.Notes, n)
	}
	if strings.TrimSpace(r.Name) == "" {
		return fail("The name is empty.")
	}
	names, amounts, weights, err := SplitSuperset(r.Name, r.Amount, r.Weight)
	if err != nil {
		return fail("%s", err.Error())
	}
	for i := range names {
		m, err := parseMember(names[i], amounts[i], weights[i])
		if err != nil {
			return fail("%s", err.Error())
		}
		p.Members = append(p.Members, m)
	}
	return p
}

// SplitSuperset is the one place that knows the superset notation (root
// AGENTS.md §10, Import format). A ` + ` in the Name (outside brackets) makes
// a superset row, one member per part, and so does the whole word "superset"
// between two names ("Iron Crosses Superset Pushups"). Amount and Weight then
// hold one value per member separated by ` ; `, or a single value that applies
// to every member. It returns one name, amount and weight per member; a row
// without ` + ` is one member and its cells are returned as they are. It
// returns an error for more than 8 members or a number of values that doesn't
// match.
func SplitSuperset(name, amount, weight string) (names, amounts, weights []string, err error) {
	names = splitOutside(supersetWord(name), " + ")
	if len(names) == 1 {
		return []string{name}, []string{amount}, []string{weight}, nil
	}
	if len(names) > 8 {
		return nil, nil, nil, fmt.Errorf("A superset has at most 8 members.")
	}
	spread := func(field, v string) ([]string, error) {
		parts := splitOutside(v, " ; ")
		switch len(parts) {
		case 1:
			out := make([]string, len(names))
			for i := range out {
				out[i] = parts[0]
			}
			return out, nil
		case len(names):
			return parts, nil
		}
		return nil, fmt.Errorf("The %s has %d parts but the name has %d members.", field, len(parts), len(names))
	}
	if amounts, err = spread("amount", amount); err != nil {
		return nil, nil, nil, err
	}
	if weights, err = spread("weight", weight); err != nil {
		return nil, nil, nil, err
	}
	return names, amounts, weights, nil
}

var reSupersetWord = regexp.MustCompile(`(?i)\s+superset\s+`)

// supersetWord returns name with the word "superset" (outside brackets, with a
// name on each side) turned into " + ".
func supersetWord(name string) string {
	var b strings.Builder
	depth, last := 0, 0
	for i := 0; i < len(name); i++ {
		switch name[i] {
		case '(', '[':
			depth++
		case ')', ']':
			if depth > 0 {
				depth--
			}
		case ' ', '\t':
			if depth != 0 {
				continue
			}
			loc := reSupersetWord.FindStringIndex(name[i:])
			if loc == nil || loc[0] != 0 {
				continue
			}
			end := i + loc[1]
			if strings.TrimSpace(name[last:i]) == "" || strings.TrimSpace(name[end:]) == "" {
				continue
			}
			b.WriteString(name[last:i])
			b.WriteString(" + ")
			last = end
			i = end - 1
		}
	}
	b.WriteString(name[last:])
	return b.String()
}

// splitOutside returns the parts of s between each sep that is not inside ( )
// or [ ].
func splitOutside(s, sep string) []string {
	var parts []string
	depth, start := 0, 0
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '(', '[':
			depth++
		case ')', ']':
			if depth > 0 {
				depth--
			}
		}
		if depth == 0 && strings.HasPrefix(s[i:], sep) {
			parts = append(parts, s[start:i])
			start = i + len(sep)
			i += len(sep) - 1
		}
	}
	return append(parts, s[start:])
}

var (
	reParen   = regexp.MustCompile(`\(([^()]*)\)`)
	reBracket = regexp.MustCompile(`\[([^\[\]]*)\]`)
	reSpaces  = regexp.MustCompile(`\s+`)
)

// extractNotes removes ( ) and [ ] text from s and returns it as notes.
func extractNotes(s string) (string, []string) {
	var notes []string
	for _, re := range []*regexp.Regexp{reParen, reBracket} {
		s = re.ReplaceAllStringFunc(s, func(m string) string {
			if t := strings.TrimSpace(m[1 : len(m)-1]); t != "" {
				notes = append(notes, t)
			}
			return " "
		})
	}
	return s, notes
}

// CleanName returns the name in raw trimmed, without a trailing ":", and its (
// ) and [ ] text as notes ("Reverse grip lat pull downs (go wide)" → name,
// note "go wide").
func CleanName(raw string) (string, []string) {
	s, notes := extractNotes(raw)
	s = strings.TrimSpace(reSpaces.ReplaceAllString(s, " "))
	s = strings.TrimSpace(strings.TrimRight(s, ": "))
	return s, notes
}

// parseMember parses one exercise of a row from its cells rawName, amount and
// weight. It returns the exercise with its sets, or an error to show as the
// row's problem.
func parseMember(rawName, amount, weight string) (Member, error) {
	name, notes := CleanName(rawName)
	if name == "" {
		return Member{}, fmt.Errorf("The name is empty.")
	}
	if len([]rune(name)) > maxName {
		return Member{}, fmt.Errorf("The name is longer than %d characters.", maxName)
	}
	m := Member{Name: name, Notes: notes}
	sh, aNotes, err := parseAmount(amount)
	if err != nil {
		return Member{}, err
	}
	m.Notes = append(m.Notes, aNotes...)
	m.Tracking, m.Style = sh.tracking, sh.style
	w, err := parseWeight(weight)
	if err != nil {
		return Member{}, err
	}
	m.Bodyweight, m.Assisted = w.bodyweight, w.assisted
	m.BlankWeight = w.blank && m.Tracking != TrackingDuration
	if m.Bodyweight && m.Assisted {
		return Member{}, fmt.Errorf("A weight can't be both BW and assisted.")
	}
	switch m.Style {
	case StyleDrop:
		// One weight per step, shared by every drop set of the row.
		perSet := len(sh.stepReps)
		weights, err := spread(w.terms, perSet, "step")
		if err != nil {
			return Member{}, err
		}
		for s := 0; s < sh.sets; s++ {
			var set Set
			for i, c := range sh.stepReps {
				set.Segments = append(set.Segments, Segment{Weight: weights[i], Reps: c.n, ToFailure: c.fail})
			}
			m.Sets = append(m.Sets, set)
		}
		if w.perSetList && sh.sets > 1 {
			return Member{}, fmt.Errorf("Per-set weights (/) don't apply to drop sets; use > for the steps.")
		}
	default:
		weights, err := spread(w.terms, sh.sets, "set")
		if err != nil {
			return Member{}, err
		}
		if w.stepList {
			return Member{}, fmt.Errorf("Per-step weights (>) need a drop set (an amount like 12>10>8).")
		}
		for i := 0; i < sh.sets; i++ {
			seg := Segment{Weight: weights[i]}
			if m.Tracking == TrackingDuration {
				seg.Seconds, seg.ToFailure = sh.seconds, sh.toFailure
			} else {
				seg.Reps, seg.ToFailure = sh.setReps[i].n, sh.setReps[i].fail
			}
			m.Sets = append(m.Sets, Set{Segments: []Segment{seg}})
		}
	}
	return m, nil
}

// spread returns the weights in terms expanded to n values: one value applies
// to all, n values apply one each, and an empty list is all zero. Any other
// number is an error, in which what names the values ("set", "step").
func spread(terms []int64, n int, what string) ([]int64, error) {
	out := make([]int64, n)
	switch len(terms) {
	case 0:
		return out, nil
	case 1:
		for i := range out {
			out[i] = terms[0]
		}
		return out, nil
	case n:
		copy(out, terms)
		return out, nil
	}
	return nil, fmt.Errorf("The weight has %d values but there are %d %ss.", len(terms), n, what)
}

// shape is what the Amount column says.
type shape struct {
	tracking string
	style    string
	sets     int
	setReps  []count // straight weight × reps: reps of each set
	stepReps []count // drop: reps of each step
	seconds  int64   // duration: seconds of each set, 0 if not written
	// toFailure: the timed sets were held to failure.
	toFailure bool
}

// count is a number of reps: "10", "F" (to failure, not counted) or "8F"
// (8 reps reached, to failure).
type count struct {
	n    int64
	fail bool
}

var (
	// Amounts are matched after failureWords, so a failure count is "f".
	reDuration     = regexp.MustCompile(`^(\d+)x(\d+)s(?:ec(?:onds?)?)?(f)?$`)
	reHoldFailure  = regexp.MustCompile(`^(\d+)xfs(?:ec(?:onds?)?)?$`)
	reDigits       = regexp.MustCompile(`^` + countPattern + `(?:x` + countPattern + `)+$`)
	reDrop         = regexp.MustCompile(`^(?:(\d+)x)?(` + countPattern + `(?:>` + countPattern + `)+)$`)
	reFailureWords = regexp.MustCompile(`failure|amrap|max`)
)

const countPattern = `(?:\d+f?|f)`

// normalizeAmount returns the Amount s in lowercase, without spaces and with
// every word for failure as "f", before anything splits on "x" ("max" has
// one).
func normalizeAmount(s string) string {
	s = strings.ToLower(strings.Join(strings.Fields(s), ""))
	return strings.ReplaceAll(reFailureWords.ReplaceAllString(s, "f"), "×", "x")
}

// parseAmount parses the Amount cell raw. It returns the sets it describes and
// the notes in brackets, or an error to show as the row's problem.
func parseAmount(raw string) (shape, []string, error) {
	s, notes := extractNotes(raw)
	s = normalizeAmount(s)
	if s == "" {
		return shape{}, nil, fmt.Errorf("The amount is empty.")
	}
	bad := fmt.Errorf("The amount %q isn't SxR, per-set reps like 15x12x12, SxNs or a drop like 12>10>8 (F for failure).", strings.TrimSpace(raw))
	if m := reDuration.FindStringSubmatch(s); m != nil {
		sets, _ := strconv.Atoi(m[1])
		sec, _ := strconv.ParseInt(m[2], 10, 64)
		if sets < 1 || sets > maxSets || sec < 1 || sec > maxSeconds {
			return shape{}, nil, fmt.Errorf("The sets or seconds are out of range.")
		}
		return shape{tracking: TrackingDuration, style: StyleStraight, sets: sets, seconds: sec, toFailure: m[3] != ""}, notes, nil
	}
	if m := reHoldFailure.FindStringSubmatch(s); m != nil {
		sets, _ := strconv.Atoi(m[1])
		if sets < 1 || sets > maxSets {
			return shape{}, nil, fmt.Errorf("The sets or seconds are out of range.")
		}
		return shape{tracking: TrackingDuration, style: StyleStraight, sets: sets, toFailure: true}, notes, nil
	}
	if m := reDrop.FindStringSubmatch(s); m != nil {
		sets := 1
		if m[1] != "" {
			sets, _ = strconv.Atoi(m[1])
		}
		steps, err := counts(m[2], ">")
		if err != nil || sets < 1 || sets > maxSets || len(steps) > maxSteps {
			return shape{}, nil, fmt.Errorf("The drop set's sets or reps are out of range.")
		}
		return shape{tracking: TrackingWeightReps, style: StyleDrop, sets: sets, stepReps: steps}, notes, nil
	}
	if reDigits.MatchString(s) {
		nums, err := counts(s, "x")
		if err != nil {
			return shape{}, nil, fmt.Errorf("The sets or reps are out of range.")
		}
		if len(nums) == 2 {
			sets := int(nums[0].n)
			if nums[0].fail {
				return shape{}, nil, bad
			}
			if sets < 1 || sets > maxSets {
				return shape{}, nil, fmt.Errorf("The sets or reps are out of range.")
			}
			reps := make([]count, sets)
			for i := range reps {
				reps[i] = nums[1]
			}
			nums = reps
		}
		if len(nums) > maxSets {
			return shape{}, nil, fmt.Errorf("The sets or reps are out of range.")
		}
		tracking := ""
		for _, c := range nums {
			if c.n > 0 || !c.fail {
				tracking = TrackingWeightReps
			}
		}
		return shape{tracking: tracking, style: StyleStraight, sets: len(nums), setReps: nums}, notes, nil
	}
	return shape{}, nil, bad
}

// counts parses the counts in s, separated by sep, where a trailing "f" means
// to failure. It returns an error when one isn't 1 to maxReps.
func counts(s, sep string) ([]count, error) {
	var out []count
	for _, p := range strings.Split(s, sep) {
		c := count{}
		p, c.fail = strings.CutSuffix(p, "f")
		if p != "" || !c.fail {
			n, err := strconv.ParseInt(p, 10, 64)
			if err != nil || n < 1 || n > maxReps {
				return nil, fmt.Errorf("out of range")
			}
			c.n = n
		}
		out = append(out, c)
	}
	return out, nil
}

// weightSpec is what the Weight column says.
type weightSpec struct {
	terms      []int64 // in hundredths; one value, or one per set or step
	blank      bool
	bodyweight bool
	assisted   bool
	perSetList bool // used "/"
	stepList   bool // used ">"
}

var reAssist = regexp.MustCompile(`assist(?:ed|ance)?`)

// parseWeight parses the Weight cell raw. It returns its values and what kind
// of weight it is, or an error to show as the row's problem.
func parseWeight(raw string) (weightSpec, error) {
	s := strings.ToLower(strings.TrimSpace(raw))
	var w weightSpec
	if s == "" {
		w.blank = true
		return w, nil
	}
	if reAssist.MatchString(s) {
		w.assisted = true
		s = strings.TrimSpace(reAssist.ReplaceAllString(s, " "))
	}
	var list []string
	switch {
	case strings.Contains(s, ">"):
		w.stepList = true
		list = strings.Split(s, ">")
	case strings.Contains(s, "/"):
		w.perSetList = true
		list = strings.Split(s, "/")
	default:
		list = []string{s}
	}
	if len(list) > maxSets {
		return weightSpec{}, fmt.Errorf("The weight has too many values.")
	}
	for _, term := range list {
		v, bw, err := parseWeightTerm(term)
		if err != nil {
			return weightSpec{}, err
		}
		if bw {
			w.bodyweight = true
		}
		w.terms = append(w.terms, v)
	}
	return w, nil
}

var reBar = regexp.MustCompile(`^bar\s*\((.*)\)$`)

// parseWeightTerm parses one weight, t: a number with optional
// lb/lbs/pound(s), BW, BW + N, or a sum A + B where a part may be bar(B) or a
// bare Bar (0). It returns hundredths of a pound and whether it is bodyweight,
// or an error to show as the row's problem.
func parseWeightTerm(t string) (int64, bool, error) {
	t = strings.TrimSpace(t)
	if t == "" {
		return 0, false, fmt.Errorf("The weight has an empty value.")
	}
	var total int64
	bw := false
	for _, part := range strings.Split(t, "+") {
		part = strings.TrimSpace(part)
		if m := reBar.FindStringSubmatch(part); m != nil {
			part = strings.TrimSpace(m[1])
		}
		if part == "bw" || part == "bodyweight" {
			bw = true
			continue
		}
		if part == "bar" {
			// A bare bar isn't counted: "Bar + 5" is 5 (bar(25) adds 25).
			continue
		}
		v, ok := parseHundredths(part)
		if !ok {
			return 0, false, fmt.Errorf("The weight %q isn't a number, BW, a sum like 25 + bar(25) or Bar + 5, or an assistance.", strings.TrimSpace(t))
		}
		total += v
	}
	if total > maxWeight {
		return 0, false, fmt.Errorf("The weight is too large.")
	}
	return total, bw, nil
}

var reUnit = regexp.MustCompile(`\s*(?:lbs?|pounds?)$`)

// parseHundredths returns s, "135", "52.5" or "135 lb", in hundredths of a
// pound, with integer maths only. It returns false when s isn't a weight; more
// than two decimals is refused unless the extra digits are zeros.
func parseHundredths(s string) (int64, bool) {
	s = strings.TrimSpace(reUnit.ReplaceAllString(strings.TrimSpace(s), ""))
	if s == "" {
		return 0, false
	}
	whole, frac, _ := strings.Cut(s, ".")
	if whole == "" {
		whole = "0"
	}
	for _, r := range whole + frac {
		if r < '0' || r > '9' {
			return 0, false
		}
	}
	if len(whole) > 7 {
		return 0, false
	}
	if len(frac) > 2 {
		if strings.Trim(frac[2:], "0") != "" {
			return 0, false
		}
		frac = frac[:2]
	}
	for len(frac) < 2 {
		frac += "0"
	}
	w, err := strconv.ParseInt(whole, 10, 64)
	if err != nil {
		return 0, false
	}
	f, _ := strconv.ParseInt(frac, 10, 64)
	return w*100 + f, true
}

var (
	reISO = regexp.MustCompile(`^(\d{4})-(\d{1,2})-(\d{1,2})$`)
	reUS  = regexp.MustCompile(`^(\d{1,2})/(\d{1,2})/(\d{2}|\d{4})$`)
)

// ParseDate reads s as YYYY-MM-DD or M/D/YYYY (a spreadsheet may give M/D/YY)
// and returns YYYY-MM-DD, or false when it isn't a real date.
func ParseDate(s string) (string, bool) {
	s = strings.TrimSpace(s)
	var y, mo, d int
	if m := reISO.FindStringSubmatch(s); m != nil {
		y, _ = strconv.Atoi(m[1])
		mo, _ = strconv.Atoi(m[2])
		d, _ = strconv.Atoi(m[3])
	} else if m := reUS.FindStringSubmatch(s); m != nil {
		mo, _ = strconv.Atoi(m[1])
		d, _ = strconv.Atoi(m[2])
		y, _ = strconv.Atoi(m[3])
		if len(m[3]) == 2 {
			y += 2000
		}
	} else {
		return "", false
	}
	if mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo) || y < 1900 || y > 2200 {
		return "", false
	}
	return fmt.Sprintf("%04d-%02d-%02d", y, mo, d), true
}

// daysIn returns the number of days in month m of year y.
func daysIn(y, m int) int {
	switch m {
	case 2:
		if y%4 == 0 && (y%100 != 0 || y%400 == 0) {
			return 29
		}
		return 28
	case 4, 6, 9, 11:
		return 30
	}
	return 31
}
