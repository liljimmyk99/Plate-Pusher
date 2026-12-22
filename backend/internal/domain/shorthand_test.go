package domain

import (
	"fmt"
	"strconv"
	"strings"
	"testing"
)

// render writes the expansion e as "10@13500 > 8@11500 | ..." for comparison:
// sets are split by " | ", segments by " > ", timed segments read "60s@0", and "
// BW" is added when e is bodyweight. It returns that text.
func render(e Expanded) string {
	var sets []string
	for _, s := range e.Sets {
		var segs []string
		for _, g := range s {
			if g.Seconds != nil {
				segs = append(segs, fmt.Sprintf("%ds@%d", *g.Seconds, g.Weight))
			} else {
				segs = append(segs, fmt.Sprintf("%d@%d", *g.Reps, g.Weight))
			}
		}
		sets = append(sets, strings.Join(segs, " > "))
	}
	out := strings.Join(sets, " | ")
	if e.Bodyweight {
		out += " BW"
	}
	return out
}

func TestParseShorthand(t *testing.T) {
	cases := []struct{ in, want string }{
		{"3x10 @135", "10@13500 | 10@13500 | 10@13500"},
		{"3X10@135", "10@13500 | 10@13500 | 10@13500"},
		{" 2 × 8 @ 132.5 lbs ", "8@13250 | 8@13250"},
		{"1x5 @2.25", "5@225"},
		{"3x10 BW", "10@0 | 10@0 | 10@0 BW"},
		{"2x8 bw + 25", "8@2500 | 8@2500 BW"},
		{"2x8 BW+2.5lb", "8@250 | 8@250 BW"},
		{"3x60s", "60s@0 | 60s@0 | 60s@0"},
		{"2x45 s @25", "45s@2500 | 45s@2500"},
		{"10@135", "10@13500"},
		{"10@135 > 8@115 > 6@95", "10@13500 > 8@11500 > 6@9500"},
		{"10@135>8@115>6@95", "10@13500 > 8@11500 > 6@9500"},
		{"6@95 > 8@115 > 10@135", "6@9500 > 8@11500 > 10@13500"},   // rising
		{"10@100 > 10@120 > 8@90", "10@10000 > 10@12000 > 8@9000"}, // mixed
		{"10 @135>115>95", "10@13500 > 10@11500 > 10@9500"},
		{"10 @95 > 115", "10@9500 > 10@11500"},
		{"@135 10>8>6", "10@13500 > 8@13500 > 6@13500"},
		{"@ 135 6 > 8", "6@13500 > 8@13500"},
		{"3x0 @135", "0@13500 | 0@13500 | 0@13500"},
	}
	for _, c := range cases {
		got, err := ParseShorthand(c.in)
		if err != nil {
			t.Errorf("%q: %v", c.in, err)
			continue
		}
		if r := render(got); r != c.want {
			t.Errorf("%q = %q, want %q", c.in, r, c.want)
		}
	}
}

func TestParseShorthandErrors(t *testing.T) {
	cases := []struct {
		in  string
		pos int
	}{
		{"", 1},
		{"   ", 4},
		{"abc", 1},
		{"3x10", 5},
		{"3x10 @", 7},
		{"3x10 @135 extra", 11},
		{"3x", 3},
		{"0x10 @100", 1},
		{"100x10 @100", 1},
		{"3x10 @1.234", 11},
		{"3x10 @1.", 9},
		{"10 135", 4},
		{"@135 10", 8},
		{"10@135 > 8.5@100", 10},
		{"10@135 >", 9},
		{"3x10 @-5", 7},
		{"9999999x1 @1", 7},
	}
	for _, c := range cases {
		_, err := ParseShorthand(c.in)
		if err == nil {
			t.Errorf("%q parsed", c.in)
			continue
		}
		if err.Pos != c.pos {
			t.Errorf("%q: position %d (%s), want %d", c.in, err.Pos, err.Issue, c.pos)
		}
	}
}

func TestShorthandFailure(t *testing.T) {
	for in, want := range map[string]string{
		"3xF @135":       "F|F|F either",
		"2x8F BW":        "8F|8F",
		"2 x max @20":    "F|F either",
		"10@135 > F@95":  "10,F",
		"F@135 > 8F@95":  "F,8F",
		"@135 10>8>F":    "10,8,F",
		"2xFs":           "F|F timed",
		"1x45sF @25":     "45F timed",
		"1x8 AMRAP @100": "8F",
	} {
		exp, err := ParseShorthand(in)
		if err != nil {
			t.Errorf("%q: %v", in, err)
			continue
		}
		sets := make([]string, len(exp.Sets))
		for i, set := range exp.Sets {
			parts := make([]string, len(set))
			for j, g := range set {
				n := g.Reps
				if exp.Duration {
					n = g.Seconds
				}
				if n != nil {
					parts[j] = strconv.FormatInt(*n, 10)
				}
				if g.ToFailure {
					parts[j] += "F"
				}
			}
			sets[i] = strings.Join(parts, ",")
		}
		got := strings.Join(sets, "|")
		if exp.Duration {
			got += " timed"
		}
		if exp.Either {
			got += " either"
		}
		if got != want {
			t.Errorf("%q = %q, want %q", in, got, want)
		}
	}
	for _, bad := range []string{"Fx10 @5", "F", "10@135 > F", "3xF"} {
		if _, err := ParseShorthand(bad); err == nil {
			t.Errorf("%q should fail", bad)
		}
	}
}
