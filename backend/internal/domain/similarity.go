package domain

import (
	"strings"
	"unicode"
)

// abbreviations expanded before comparing names (root AGENTS.md §6, use case 12).
var abbreviations = map[string]string{
	"db": "dumbbell",
	"bb": "barbell",
	"kb": "kettlebell",
	"oh": "overhead",
}

// NormalizeName returns s in the form names are compared in: lowercase,
// abbreviations (DB, BB, KB, OH) expanded as whole words, and spaces, hyphens
// and punctuation dropped. "DB Bench-Press" and "dumbbell bench press" both
// become "dumbbellbenchpress".
func NormalizeName(s string) string {
	var b strings.Builder
	for _, tok := range strings.FieldsFunc(strings.ToLower(s), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	}) {
		if full, ok := abbreviations[tok]; ok {
			tok = full
		}
		b.WriteString(tok)
	}
	return b.String()
}

// Similar reports whether the names a and b are probably the same exercise:
// equal after normalising, or within a small edit distance
// (Damerau–Levenshtein ≤ 2, and ≤ 1 when the shorter name is under 8
// characters, so short names don't match by accident). Two names that
// normalise to nothing are never similar.
func Similar(a, b string) bool {
	na, nb := NormalizeName(a), NormalizeName(b)
	if na == "" || nb == "" {
		return false
	}
	if na == nb {
		return true
	}
	ra, rb := []rune(na), []rune(nb)
	limit := 2
	if min(len(ra), len(rb)) < 8 {
		limit = 1
	}
	if abs(len(ra)-len(rb)) > limit {
		return false
	}
	return editDistance(ra, rb) <= limit
}

// abs returns n without its sign.
func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

// editDistance returns how many edits turn a into b, using the
// optimal-string-alignment form of Damerau–Levenshtein: insert, delete,
// substitute or swap two neighbours, each costing one.
func editDistance(a, b []rune) int {
	prev2 := make([]int, len(b)+1)
	prev := make([]int, len(b)+1)
	cur := make([]int, len(b)+1)
	for j := range prev {
		prev[j] = j
	}
	for i := 1; i <= len(a); i++ {
		cur[0] = i
		for j := 1; j <= len(b); j++ {
			cost := 1
			if a[i-1] == b[j-1] {
				cost = 0
			}
			cur[j] = min(prev[j]+1, cur[j-1]+1, prev[j-1]+cost)
			if i > 1 && j > 1 && a[i-1] == b[j-2] && a[i-2] == b[j-1] {
				cur[j] = min(cur[j], prev2[j-2]+1)
			}
		}
		prev2, prev, cur = prev, cur, prev2
	}
	return prev[len(b)]
}
