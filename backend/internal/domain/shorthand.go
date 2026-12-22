package domain

import (
	"fmt"
	"strings"
)

// Shorthand for logging (root AGENTS.md §6, use case 6; backend/AGENTS.md):
//
//	3x10 @135       three sets of 10 at 135
//	3x10 BW         three sets of 10 at bodyweight; 3x10 BW+25 adds 25
//	3x60s           three sets of 60 seconds (3x60s @25 adds weight)
//	10@135          one set of 10 at 135
//	10@135 > 8@115 > 6@95   one drop set, one segment per step, any direction
//	10 @135>115>95  a drop with the same reps each step
//	@135 10>8>6     a drop with the same weight each step
//	3xF @135        three sets to failure (F, Failure, AMRAP or Max)
//	3x8F @135       the same, having reached 8 reps
//	10@135 > F@95   a drop ending in failure
//	3xFs, 3x45sF    timed sets held to failure
//
// Case-insensitive with flexible spaces; "x" or "×"; weights may carry up to
// two decimals and an optional lb/lbs unit, and convert to hundredths exactly.

// ShorthandError is input the parser can't read: Pos is the 1-based
// character position of the problem.
type ShorthandError struct {
	Pos   int
	Issue string
}

// Error returns the problem with its position.
func (e *ShorthandError) Error() string { return fmt.Sprintf("at position %d: %s", e.Pos, e.Issue) }

// Expanded is what shorthand expands into: sets, each with its segments.
// Bodyweight is true when the input said BW.
type Expanded struct {
	Sets       [][]Seg
	Bodyweight bool
	Duration   bool
	// Either: an uncounted "F" says neither reps nor time, so it fits the
	// entry's exercise whichever way it is tracked.
	Either bool
}

type scanner struct {
	s   []rune
	pos int
}

// ws skips spaces and tabs.
func (sc *scanner) ws() {
	for sc.pos < len(sc.s) && (sc.s[sc.pos] == ' ' || sc.s[sc.pos] == '\t') {
		sc.pos++
	}
}

// peek returns the next character without consuming it, or 0 at the end.
func (sc *scanner) peek() rune {
	if sc.pos >= len(sc.s) {
		return 0
	}
	return sc.s[sc.pos]
}

// fail returns an error with this issue at the current position (counted from
// 1).
func (sc *scanner) fail(issue string) *ShorthandError {
	return &ShorthandError{Pos: sc.pos + 1, Issue: issue}
}

// eat skips spaces and consumes r if it is next. It reports whether it was.
func (sc *scanner) eat(r rune) bool {
	sc.ws()
	if sc.peek() == r {
		sc.pos++
		return true
	}
	return false
}

// word skips spaces and consumes the text w if it is next. It reports whether
// it was.
func (sc *scanner) word(w string) bool {
	sc.ws()
	rs := []rune(w)
	if sc.pos+len(rs) > len(sc.s) || string(sc.s[sc.pos:sc.pos+len(rs)]) != w {
		return false
	}
	sc.pos += len(rs)
	return true
}

// isDigit reports whether r is an ASCII digit.
func isDigit(r rune) bool { return r >= '0' && r <= '9' }

// integer reads a whole number of at most 6 digits. what names the number in
// errors. It returns the number, or an error when there is none or it is too
// long.
func (sc *scanner) integer(what string) (int64, *ShorthandError) {
	sc.ws()
	start := sc.pos
	var n int64
	for isDigit(sc.peek()) {
		if sc.pos-start >= 6 {
			return 0, sc.fail(what + " is too large")
		}
		n = n*10 + int64(sc.peek()-'0')
		sc.pos++
	}
	if sc.pos == start {
		return 0, sc.fail("expected " + what)
	}
	return n, nil
}

// weight reads a number with up to two decimals, and an optional unit. It
// returns hundredths of a pound, or an error at the bad character.
func (sc *scanner) weight() (int64, *ShorthandError) {
	whole, err := sc.integer("a weight")
	if err != nil {
		return 0, err
	}
	w := whole * 100
	if sc.peek() == '.' {
		sc.pos++
		scale := int64(10)
		digits := 0
		for isDigit(sc.peek()) {
			if digits == 2 {
				return 0, sc.fail("use at most two decimals")
			}
			w += int64(sc.peek()-'0') * scale
			scale /= 10
			digits++
			sc.pos++
		}
		if digits == 0 {
			return 0, sc.fail("expected digits after the decimal point")
		}
	}
	if !sc.word("lbs") {
		sc.word("lb")
	}
	return w, nil
}

// end returns nil when only spaces are left, otherwise an error at the first
// unexpected character.
func (sc *scanner) end() *ShorthandError {
	sc.ws()
	if sc.pos < len(sc.s) {
		return sc.fail(fmt.Sprintf("unexpected %q", string(sc.s[sc.pos])))
	}
	return nil
}

// count is a number of reps: "10", "F" (to failure, not counted) or "8F".
type count struct {
	n    int64
	has  bool // a number was written
	fail bool
}

// failure consumes a word for "to failure" if one is next. It reports whether
// it was.
func (sc *scanner) failure() bool {
	return sc.word("failure") || sc.word("amrap") || sc.word("max") || sc.word("f")
}

// count reads reps or seconds: a number, a word for failure, or both ("8F").
// what names the number in errors. It returns the count, or an error when
// neither is there.
func (sc *scanner) count(what string) (count, *ShorthandError) {
	if sc.failure() {
		return count{fail: true}, nil
	}
	n, err := sc.integer(what)
	if err != nil {
		return count{}, err
	}
	return count{n: n, has: true, fail: sc.failure()}, nil
}

// repsSeg returns one segment of c reps (none for an uncounted failure) at
// weight, in hundredths of a pound.
func repsSeg(c count, weight int64) Seg {
	s := Seg{Weight: weight, ToFailure: c.fail}
	if c.has {
		n := c.n
		s.Reps = &n
	}
	return s
}

// ParseShorthand expands input, one line of shorthand, into sets. It returns
// them, or an error with the position of the first problem.
func ParseShorthand(input string) (Expanded, *ShorthandError) {
	sc := &scanner{s: []rune(strings.ToLower(input))}
	sc.ws()
	if sc.pos == len(sc.s) {
		return Expanded{}, sc.fail("enter sets like 3x10 @135")
	}
	if sc.eat('@') { // @W R>R>R
		w, err := sc.weight()
		if err != nil {
			return Expanded{}, err
		}
		var set []Seg
		for {
			r, err := sc.count("reps")
			if err != nil {
				return Expanded{}, err
			}
			set = append(set, repsSeg(r, w))
			if !sc.eat('>') {
				break
			}
		}
		if len(set) < 2 {
			return Expanded{}, sc.fail("a drop set needs at least two steps, like @135 10>8>6")
		}
		return Expanded{Sets: [][]Seg{set}}, sc.end()
	}
	first, err := sc.count("a number")
	if err != nil {
		return Expanded{}, err
	}
	switch {
	case !first.fail && (sc.eat('x') || sc.eat('×')):
		return sc.setsTail(first.n)
	case sc.eat('@'):
		return sc.dropTail(first)
	default:
		sc.ws()
		return Expanded{}, sc.fail("expected x (as in 3x10) or @ (as in 10@135)")
	}
}

// setsTail parses what follows "N x": "R @W", "R BW[+W]" or "Ds [@W]". n is
// the number of sets already read. It returns that many equal sets, or an
// error.
func (sc *scanner) setsTail(n int64) (Expanded, *ShorthandError) {
	if n < 1 || n > MaxSets {
		return Expanded{}, &ShorthandError{Pos: 1, Issue: "sets must be between 1 and 99"}
	}
	v, err := sc.count("reps or seconds")
	if err != nil {
		return Expanded{}, err
	}
	out := Expanded{}
	sc.ws()
	if sc.peek() == 's' {
		sc.pos++
		v.fail = sc.failure() || v.fail
		var w int64
		if sc.eat('@') {
			if w, err = sc.weight(); err != nil {
				return Expanded{}, err
			}
		}
		out.Duration = true
		for i := int64(0); i < n; i++ {
			seg := Seg{Weight: w, ToFailure: v.fail}
			if v.has {
				s := v.n
				seg.Seconds = &s
			}
			out.Sets = append(out.Sets, []Seg{seg})
		}
		return out, sc.end()
	}
	var w int64
	switch {
	case sc.eat('@'):
		if w, err = sc.weight(); err != nil {
			return Expanded{}, err
		}
	case sc.word("bw"):
		out.Bodyweight = true
		if sc.eat('+') {
			if w, err = sc.weight(); err != nil {
				return Expanded{}, err
			}
		}
	default:
		sc.ws()
		return Expanded{}, sc.fail("add a weight, like @135 or BW")
	}
	out.Either = !v.has
	for i := int64(0); i < n; i++ {
		out.Sets = append(out.Sets, []Seg{repsSeg(v, w)})
	}
	return out, sc.end()
}

// dropTail parses what follows "R @": "W" (one set), then "> R@W" steps or ">
// W" steps with the same reps. reps is the count already read. It returns one
// set with a segment per step, or an error.
func (sc *scanner) dropTail(reps count) (Expanded, *ShorthandError) {
	w, err := sc.weight()
	if err != nil {
		return Expanded{}, err
	}
	set := []Seg{repsSeg(reps, w)}
	for sc.eat('>') {
		start := sc.pos
		if sc.failure() { // F@W
			if !sc.eat('@') {
				return Expanded{}, sc.fail("add a weight, like F@95")
			}
			sw, err := sc.weight()
			if err != nil {
				return Expanded{}, err
			}
			set = append(set, repsSeg(count{fail: true}, sw))
			continue
		}
		n, err := sc.weight()
		if err != nil {
			return Expanded{}, err
		}
		fail := sc.failure()
		if fail && !strings.ContainsRune(string(sc.s[sc.pos:]), '@') {
			return Expanded{}, sc.fail("add a weight, like 8F@95")
		}
		if sc.eat('@') { // R@W: the number read was reps
			if n%100 != 0 {
				sc.pos = start
				sc.ws()
				return Expanded{}, sc.fail("reps are whole numbers")
			}
			sw, err := sc.weight()
			if err != nil {
				return Expanded{}, err
			}
			set = append(set, repsSeg(count{n: n / 100, has: true, fail: fail}, sw))
		} else { // W: same reps as the first step
			set = append(set, repsSeg(reps, n))
		}
	}
	return Expanded{Sets: [][]Seg{set}}, sc.end()
}
