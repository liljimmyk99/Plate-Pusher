package store

import (
	"context"
	"database/sql"
	"sort"
	"strings"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// Match kinds for an imported name.
const (
	MatchExact   = "exact"   // equals an exercise name or a display name in either word order (ignoring case)
	MatchAlias   = "alias"   // equals a saved alias (ignoring case)
	MatchSimilar = "similar" // looks like one or more existing exercises: a review question
	MatchNew     = "new"     // nothing like it exists
)

// maxSimilar caps the exercises offered for one similar name.
const maxSimilar = 5

// ExerciseRef names an exercise a name matched, and the variation it picked
// (a display name, or an alias saved with a variation).
type ExerciseRef struct {
	ID          int64
	Name        string
	Archived    bool
	VariationID *int64
}

// NameMatch is how one imported name relates to the user's library.
type NameMatch struct {
	Name string
	Kind string
	// Exercise is the match for exact and alias.
	Exercise *ExerciseRef
	// Similar lists the candidates for a similar name, best first.
	Similar []ExerciseRef
}

// displayKeys returns the ways the display name of an exercise and variation
// can be written: "Bicep Curl · Seated", "Bicep Curl Seated" and "Seated Bicep
// Curl".
func displayKeys(exercise, variation string) []string {
	return []string{exercise + " · " + variation, exercise + " " + variation, variation + " " + exercise}
}

// MatchNames matches each name against the user's exercise names, display
// names (both word orders) and aliases (case-insensitively), then by
// similarity (backend/AGENTS.md "Imports"). Results are in the order of names.
// Archived exercises and variations match too, so an import never creates a
// duplicate of one. ctx cancels the query, q is the database or a transaction,
// and userID is the owner. It returns one match per name.
func MatchNames(ctx context.Context, q queryer, userID int64, names []string) ([]NameMatch, error) {
	type entry struct {
		ref   ExerciseRef
		label string // the name, display name or alias text compared
	}
	var exact = map[string]ExerciseRef{} // lowercased exercise or display name
	var aliases = map[string]ExerciseRef{}
	var all []entry
	key := func(s string) string { return strings.ToLower(strings.Join(strings.Fields(s), " ")) }

	rows, err := q.QueryContext(ctx,
		`SELECT e.id, e.name, e.archived, va.id, va.name FROM exercises e LEFT JOIN variations va ON va.exercise_id = e.id AND va.name IS NOT NULL
		  WHERE e.user_id = ? ORDER BY e.id, va.sort_order, va.id`, userID)
	if err != nil {
		return nil, err
	}
	var displays []entry
	for rows.Next() {
		var r ExerciseRef
		var vid sql.NullInt64
		var vname sql.NullString
		if err := rows.Scan(&r.ID, &r.Name, &r.Archived, &vid, &vname); err != nil {
			rows.Close()
			return nil, err
		}
		if _, ok := exact[key(r.Name)]; !ok {
			exact[key(r.Name)] = r
			all = append(all, entry{r, r.Name})
		}
		if vid.Valid {
			d := r
			d.VariationID = &vid.Int64
			for _, k := range displayKeys(r.Name, vname.String) {
				displays = append(displays, entry{d, k})
			}
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	// An exercise's own name wins over another's display name.
	for _, d := range displays {
		if _, ok := exact[key(d.label)]; !ok {
			exact[key(d.label)] = d.ref
		}
		all = append(all, d)
	}
	arows, err := q.QueryContext(ctx,
		`SELECT a.alias, a.variation_id, e.id, e.name, e.archived FROM exercise_aliases a JOIN exercises e ON e.id = a.exercise_id
		  WHERE a.user_id = ?`, userID)
	if err != nil {
		return nil, err
	}
	for arows.Next() {
		var alias string
		var vid sql.NullInt64
		var r ExerciseRef
		if err := arows.Scan(&alias, &vid, &r.ID, &r.Name, &r.Archived); err != nil {
			arows.Close()
			return nil, err
		}
		r.VariationID = nullInt(vid)
		aliases[key(alias)] = r
		all = append(all, entry{r, alias})
	}
	arows.Close()
	if err := arows.Err(); err != nil {
		return nil, err
	}

	out := make([]NameMatch, len(names))
	for i, name := range names {
		k := key(name)
		m := NameMatch{Name: name, Kind: MatchNew}
		if r, ok := exact[k]; ok {
			m.Kind, m.Exercise = MatchExact, &r
		} else if r, ok := aliases[k]; ok {
			m.Kind, m.Exercise = MatchAlias, &r
		} else {
			seen := map[int64]bool{}
			for _, e := range all {
				if domain.Similar(name, e.label) && !seen[e.ref.ID] {
					seen[e.ref.ID] = true
					m.Similar = append(m.Similar, e.ref)
				}
			}
			if len(m.Similar) > 0 {
				sort.SliceStable(m.Similar, func(a, b int) bool {
					return strings.ToLower(m.Similar[a].Name) < strings.ToLower(m.Similar[b].Name)
				})
				if len(m.Similar) > maxSimilar {
					m.Similar = m.Similar[:maxSimilar]
				}
				m.Kind = MatchSimilar
			}
		}
		out[i] = m
	}
	return out, nil
}

// addAliasTx saves alias on an exercise ("Same exercise" in import review),
// with the variation it means (nil for the exercise alone), so later imports
// match it. The variation must be one of the exercise's: the table's
// variation_id has no composite key, so this is the check. It does nothing
// when the text already is the exercise's name or one of its aliases (created
// is false), and refuses text that names or is an alias of a different
// exercise. ctx cancels the work, tx is the caller's transaction and userID is
// the owner. exerciseID is the exercise. variationID is the variation it
// stands for, or nil for the exercise as a whole. It returns true when a new
// alias was saved.
func addAliasTx(ctx context.Context, tx *sql.Tx, userID, exerciseID int64, variationID *int64, alias string) (created bool, err error) {
	alias = strings.TrimSpace(alias)
	if alias == "" || len([]rune(alias)) > 80 {
		return false, invalid("alias", "must be 1 to 80 characters")
	}
	if variationID != nil {
		ok, err := exists(ctx, tx, `SELECT 1 FROM variations WHERE id = ? AND exercise_id = ? AND user_id = ?`, *variationID, exerciseID, userID)
		if err != nil {
			return false, err
		}
		if !ok {
			return false, invalid("variation_id", "is not one of the exercise's variations")
		}
	}
	var owner int64
	err = tx.QueryRowContext(ctx,
		`SELECT id FROM exercises WHERE user_id = ? AND name = ?
		 UNION ALL SELECT exercise_id FROM exercise_aliases WHERE user_id = ? AND alias = ? LIMIT 1`,
		userID, alias, userID, alias).Scan(&owner)
	switch {
	case err == nil && owner == exerciseID:
		return false, nil
	case err == nil:
		return false, conflict("alias_taken", "That name already belongs to another exercise.")
	case err != sql.ErrNoRows:
		return false, err
	}
	_, err = tx.ExecContext(ctx,
		`INSERT INTO exercise_aliases (user_id, exercise_id, variation_id, alias) VALUES (?, ?, ?, ?)`, userID, exerciseID, variationID, alias)
	if isFKViolation(err) {
		return false, ErrNotFound
	}
	return err == nil, err
}
