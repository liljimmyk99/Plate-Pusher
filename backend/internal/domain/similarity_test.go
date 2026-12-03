package domain

import "testing"

func TestNormalizeName(t *testing.T) {
	for in, want := range map[string]string{
		"Bench Press":          "benchpress",
		"  bench-press ":       "benchpress",
		"DB Bench Press":       "dumbbellbenchpress",
		"db.bench press":       "dumbbellbenchpress",
		"BB Row":               "barbellrow",
		"KB Swing":             "kettlebellswing",
		"OH Press":             "overheadpress",
		"Dumbbell Bench Press": "dumbbellbenchpress",
		"Dbl Curl":             "dblcurl", // only whole-word abbreviations expand
		"Lat Pull-down (wide)": "latpulldownwide",
		"":                     "",
		"---":                  "",
	} {
		if got := NormalizeName(in); got != want {
			t.Errorf("NormalizeName(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSimilar(t *testing.T) {
	yes := [][2]string{
		{"Bench Press", "bench press"},
		{"Bench Press", "Bench-Press"},
		{"Bench Press", "BenchPress"},
		{"DB Bench Press", "Dumbbell Bench Press"},
		{"BB Squat", "barbell squat"},
		{"OH Press", "Overhead Press"},
		{"KB Swing", "Kettlebell Swing"},
		{"Lat Pulldown", "Lat Pull down"},
		{"Romanian Deadlift", "Romainian Deadlift"}, // one insertion, long name
		{"Romanian Deadlift", "Romanain Deadlift"},  // one swap
		{"Romanian Deadlift", "Romanian Deadlifts"}, // plural
		{"Incline Dumbbell Press", "Incline Dumbell Press"},
		{"Squat", "Squats"}, // distance 1 on a short name
	}
	for _, p := range yes {
		if !Similar(p[0], p[1]) || !Similar(p[1], p[0]) {
			t.Errorf("%q and %q should be similar", p[0], p[1])
		}
	}
	for _, p := range [][2]string{
		{"Bench Press", "Incline Bench Press"},
		{"Squat", "Squid"},
		{"Leg Press", "Leg Curl"},
		{"Barbell Row", "Dumbbell Row"},
		{"Deadlift", "Dead Lifts Heavy"},
		{"", ""},
		{"---", "..."},
		{"Bench Press", ""},
	} {
		if Similar(p[0], p[1]) {
			t.Errorf("%q and %q should not be similar", p[0], p[1])
		}
	}
}

func TestSimilarShortNamesAreStricter(t *testing.T) {
	// 7 normalised characters: one edit allowed, two not.
	if !Similar("Pullup", "Pull ups") { // pullup / pullups
		t.Error("one edit on a short name")
	}
	if Similar("Curlss", "Curl") { // curlss / curl: two edits
		t.Error("two edits on a short name")
	}
	// 8+ characters: two edits allowed.
	if !Similar("Deadlifts", "Deadlift") || !Similar("Deadlifted", "Deadlifts") {
		t.Error("two edits on a long name")
	}
}

func TestEditDistance(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want int
	}{
		{"", "", 0}, {"abc", "abc", 0}, {"abc", "", 3}, {"abc", "abd", 1}, {"ab", "ba", 1}, {"kitten", "sitting", 3}, {"ca", "abc", 3},
	} {
		if got := editDistance([]rune(c.a), []rune(c.b)); got != c.want {
			t.Errorf("distance(%q,%q) = %d, want %d", c.a, c.b, got, c.want)
		}
	}
}
