package store

import (
	"context"
	"database/sql"
	"slices"
	"strings"
)

// SearchPageSize is how many workouts one search answers with.
const SearchPageSize = 20

// SearchExercise is an exercise holding every searched word.
type SearchExercise struct {
	ID       int64
	Name     string
	Archived bool
	// MatchedVariations hold at least one word and, with the exercise's name
	// and aliases, every word.
	MatchedVariations []Variation
}

// SearchRoutine is a routine holding every searched word.
type SearchRoutine struct {
	ID        int64
	Name      string
	GroupName *string
	// MatchedIn is the "exercise · variation" that matched, when the name and
	// notes alone didn't.
	MatchedIn *string
}

// SearchWorkout is a finished workout holding every searched word.
type SearchWorkout struct {
	ID          int64
	RoutineName *string
	Date        string
	MatchedIn   *string
}

// SearchResults is everything a search found; Workouts is one page of
// WorkoutTotal.
type SearchResults struct {
	Exercises    []SearchExercise
	Routines     []SearchRoutine
	Workouts     []SearchWorkout
	WorkoutTotal int
}

// fold returns s in a form comparable ignoring case in any script; going
// through upper case also joins letters with two lower forms (σ and ς).
func fold(s string) string { return strings.ToLower(strings.ToUpper(s)) }

// foldAll returns fields folded and joined so that a word can't match across
// two of them.
func foldAll(fields ...string) string { return fold(strings.Join(fields, "\n")) }

// deref returns the text p points at, or "" when it is nil.
func deref(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// missing returns the words that text doesn't hold.
func missing(text string, words []string) []string {
	var out []string
	for _, w := range words {
		if !strings.Contains(text, w) {
			out = append(out, w)
		}
	}
	return out
}

// itemExercise is one "exercise · variation" inside a routine or workout.
type itemExercise struct{ label, text string }

// matchItem reports whether an item's own text, its extra texts and its
// contents together hold every one of words. matchedIn is nil when own holds
// them all, or when no exercise holds any; otherwise it is the first exercise
// holding a word own lacks, else the first holding any word.
func matchItem(own string, extra []string, contents []itemExercise, words []string) (matchedIn *string, ok bool) {
	lacking := missing(own, words)
	if len(lacking) == 0 {
		return nil, true
	}
	all := []string{own}
	all = append(all, extra...)
	for _, c := range contents {
		all = append(all, c.text)
	}
	if len(missing(strings.Join(all, "\n"), words)) > 0 {
		return nil, false
	}
	for _, want := range [][]string{lacking, words} {
		for _, c := range contents {
			if len(missing(c.text, want)) < len(want) {
				return &c.label, true
			}
		}
	}
	return nil, true
}

// Search finds the user's exercises, routines and finished workouts that hold
// every white-space separated word of query, ignoring case. Matching is done
// here rather than in SQL, whose lower() only knows ASCII. ctx cancels the
// work, db is the database and userID is the signed-in user. workoutsOffset
// skips that many workouts, for the next page. It returns the matches, or a
// validation error for a blank query.
func Search(ctx context.Context, db *sql.DB, userID int64, query string, workoutsOffset int) (SearchResults, error) {
	out := SearchResults{Exercises: []SearchExercise{}, Routines: []SearchRoutine{}, Workouts: []SearchWorkout{}}
	words := strings.Fields(fold(query))
	if len(words) == 0 {
		return out, invalid("q", "is required")
	}
	exercises, err := loadExercises(ctx, db, userID, "")
	if err != nil {
		return out, err
	}
	aliases, err := searchAliases(ctx, db, userID)
	if err != nil {
		return out, err
	}
	// names holds each variation's "exercise · variation".
	names := map[int64]itemExercise{}
	for _, e := range exercises {
		called := append([]string{e.Name}, aliases[e.ID]...)
		text := slices.Clone(called)
		matched := []Variation{}
		for _, v := range e.Variations {
			names[v.ID] = itemExercise{label: v.DisplayName, text: foldAll(e.Name, deref(v.Name))}
			text = append(text, deref(v.Name), deref(v.Notes))
			own := foldAll(deref(v.Name), deref(v.Notes))
			if len(missing(own, words)) < len(words) && len(missing(own+"\n"+foldAll(called...), words)) == 0 {
				matched = append(matched, v)
			}
		}
		if len(missing(foldAll(text...), words)) == 0 {
			out.Exercises = append(out.Exercises, SearchExercise{ID: e.ID, Name: e.Name, Archived: e.Archived, MatchedVariations: matched})
		}
	}
	if out.Routines, err = searchRoutines(ctx, db, userID, words, names); err != nil {
		return out, err
	}
	workouts, err := searchWorkouts(ctx, db, userID, words, names)
	if err != nil {
		return out, err
	}
	out.WorkoutTotal = len(workouts)
	from := min(max(workoutsOffset, 0), len(workouts))
	out.Workouts = workouts[from:min(from+SearchPageSize, len(workouts))]
	return out, nil
}

// searchAliases returns the user's exercise aliases by exercise id. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner.
func searchAliases(ctx context.Context, q queryer, userID int64) (map[int64][]string, error) {
	rows, err := q.QueryContext(ctx, `SELECT exercise_id, alias FROM exercise_aliases WHERE user_id = ?`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64][]string{}
	for rows.Next() {
		var id int64
		var alias string
		if err := rows.Scan(&id, &alias); err != nil {
			return nil, err
		}
		out[id] = append(out[id], alias)
	}
	return out, rows.Err()
}

// contentsBy runs query with args, reading rows of (owner id, variation id,
// superset name). It returns each owner's exercises, in row order, and folded
// superset names, both by owner id. ctx cancels the query, q is the database
// or a transaction, and names holds each variation's name.
func contentsBy(ctx context.Context, q queryer, names map[int64]itemExercise, query string, args ...any) (map[int64][]itemExercise, map[int64][]string, error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	contents, supersets := map[int64][]itemExercise{}, map[int64][]string{}
	for rows.Next() {
		var owner, variation int64
		var superset sql.NullString
		if err := rows.Scan(&owner, &variation, &superset); err != nil {
			return nil, nil, err
		}
		contents[owner] = append(contents[owner], names[variation])
		if superset.Valid {
			supersets[owner] = append(supersets[owner], fold(superset.String))
		}
	}
	return contents, supersets, rows.Err()
}

// searchRoutines returns the routines holding every one of words, by name. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner. names holds each variation's name.
func searchRoutines(ctx context.Context, q queryer, userID int64, words []string, names map[int64]itemExercise) ([]SearchRoutine, error) {
	routines, err := loadRoutines(ctx, q, userID, "")
	if err != nil {
		return nil, err
	}
	groups, err := ListRoutineGroups(ctx, q, userID)
	if err != nil {
		return nil, err
	}
	groupNames := map[int64]string{}
	for _, g := range groups {
		groupNames[g.ID] = g.Name
	}
	contents, supersets, err := contentsBy(ctx, q, names,
		`SELECT i.routine_id, v.variation_id, s.name
		   FROM routine_items i
		   LEFT JOIN supersets s ON s.id = i.superset_id AND s.user_id = i.user_id
		   LEFT JOIN superset_members m ON m.superset_id = s.id AND m.user_id = i.user_id
		   JOIN variants v ON v.id = coalesce(i.variant_id, m.variant_id) AND v.user_id = i.user_id
		  WHERE i.user_id = ? ORDER BY i.routine_id, i.position, m.position`, userID)
	if err != nil {
		return nil, err
	}
	out := []SearchRoutine{}
	for _, r := range routines {
		var group *string
		if r.GroupID != nil {
			if name, ok := groupNames[*r.GroupID]; ok {
				group = &name
			}
		}
		extra := append([]string{fold(deref(group))}, supersets[r.ID]...)
		if in, ok := matchItem(foldAll(r.Name, deref(r.Notes)), extra, contents[r.ID], words); ok {
			out = append(out, SearchRoutine{ID: r.ID, Name: r.Name, GroupName: group, MatchedIn: in})
		}
	}
	slices.SortStableFunc(out, func(a, b SearchRoutine) int { return strings.Compare(fold(a.Name), fold(b.Name)) })
	return out, nil
}

// searchWorkouts returns every finished workout holding every one of words,
// newest first. ctx cancels the query, q is the database or a transaction, and
// userID is the owner. names holds each variation's name.
func searchWorkouts(ctx context.Context, q queryer, userID int64, words []string, names map[int64]itemExercise) ([]SearchWorkout, error) {
	// What was logged, not what was planned: skipped entries and swapped-out
	// variants have no part in it.
	contents, _, err := contentsBy(ctx, q, names,
		`SELECT e.workout_id, v.variation_id, NULL
		   FROM workout_entries e
		   JOIN logged_sets s ON s.entry_id = e.id AND s.user_id = e.user_id
		   JOIN variants v ON v.id = s.variant_id AND v.user_id = e.user_id
		   LEFT JOIN superset_members m ON m.superset_id = e.superset_id AND m.variant_id = s.variant_id
		  WHERE e.user_id = ? AND e.status = 'done'
		  GROUP BY e.id, s.variant_id
		  ORDER BY e.workout_id, e.position, coalesce(m.position, 0), s.variant_id`, userID)
	if err != nil {
		return nil, err
	}
	notes, err := q.QueryContext(ctx,
		`SELECT workout_id, notes FROM workout_entries WHERE user_id = ? AND notes IS NOT NULL ORDER BY workout_id, position`, userID)
	if err != nil {
		return nil, err
	}
	defer notes.Close()
	entryNotes := map[int64][]string{}
	for notes.Next() {
		var id int64
		var n string
		if err := notes.Scan(&id, &n); err != nil {
			return nil, err
		}
		entryNotes[id] = append(entryNotes[id], fold(n))
	}
	if err := notes.Err(); err != nil {
		return nil, err
	}

	rows, err := q.QueryContext(ctx,
		`SELECT id, routine_name, date, notes FROM workouts
		  WHERE user_id = ? AND finished_at IS NOT NULL ORDER BY date DESC, finished_at DESC, id DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SearchWorkout{}
	for rows.Next() {
		var w SearchWorkout
		var name, note sql.NullString
		if err := rows.Scan(&w.ID, &name, &w.Date, &note); err != nil {
			return nil, err
		}
		w.RoutineName = nullStr(name)
		title := "Empty workout"
		if name.Valid {
			title = name.String
		}
		in, ok := matchItem(foldAll(title, note.String), entryNotes[w.ID], contents[w.ID], words)
		if ok {
			w.MatchedIn = in
			out = append(out, w)
		}
	}
	return out, rows.Err()
}
