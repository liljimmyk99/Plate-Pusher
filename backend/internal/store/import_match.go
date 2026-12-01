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
	MatchExact   = "exact"   // equals an exercise name (ignoring case)
	MatchAlias   = "alias"   // equals a saved alias (ignoring case)
	MatchSimilar = "similar" // looks like one or more existing exercises: a review question
	MatchNew     = "new"     // nothing like it exists
)

// maxSimilar caps the exercises offered for one similar name.
const maxSimilar = 5

// ExerciseRef names an exercise a name matched.
type ExerciseRef struct {
	ID       int64
	Name     string
	Archived bool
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

// MatchNames matches each name against the user's exercise names and aliases
// (case-insensitively), then by similarity (backend/AGENTS.md "Imports").
// Results are in the order of names. Archived exercises match too, so an
// import never creates a duplicate of one.
func MatchNames(ctx context.Context, q queryer, userID int64, names []string) ([]NameMatch, error) {
	type entry struct {
		ref   ExerciseRef
		label string // the name or alias text compared
	}
	var exact = map[string]ExerciseRef{} // lowercased exercise name
	var aliases = map[string]ExerciseRef{}
	var all []entry

	rows, err := q.QueryContext(ctx, `SELECT id, name, archived FROM exercises WHERE user_id = ?`, userID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var r ExerciseRef
		if err := rows.Scan(&r.ID, &r.Name, &r.Archived); err != nil {
			rows.Close()
			return nil, err
		}
		exact[strings.ToLower(r.Name)] = r
		all = append(all, entry{r, r.Name})
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	arows, err := q.QueryContext(ctx,
		`SELECT a.alias, e.id, e.name, e.archived FROM exercise_aliases a JOIN exercises e ON e.id = a.exercise_id
		  WHERE a.user_id = ?`, userID)
	if err != nil {
		return nil, err
	}
	for arows.Next() {
		var alias string
		var r ExerciseRef
		if err := arows.Scan(&alias, &r.ID, &r.Name, &r.Archived); err != nil {
			arows.Close()
			return nil, err
		}
		aliases[strings.ToLower(alias)] = r
		all = append(all, entry{r, alias})
	}
	arows.Close()
	if err := arows.Err(); err != nil {
		return nil, err
	}

	out := make([]NameMatch, len(names))
	for i, name := range names {
		key := strings.ToLower(strings.TrimSpace(name))
		m := NameMatch{Name: name, Kind: MatchNew}
		if r, ok := exact[key]; ok {
			m.Kind, m.Exercise = MatchExact, &r
		} else if r, ok := aliases[key]; ok {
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

// addAliasTx saves alias on an exercise ("Same exercise" in import review) so
// later imports match it. It does nothing when the text already is the
// exercise's name or one of its aliases (created is false), and refuses text
// that names or is an alias of a different exercise.
func addAliasTx(ctx context.Context, tx *sql.Tx, userID, exerciseID int64, alias string) (created bool, err error) {
	alias = strings.TrimSpace(alias)
	if alias == "" || len([]rune(alias)) > 80 {
		return false, invalid("alias", "must be 1 to 80 characters")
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
	res, err := tx.ExecContext(ctx,
		`INSERT INTO exercise_aliases (user_id, exercise_id, alias) VALUES (?, ?, ?)`, userID, exerciseID, alias)
	if err != nil {
		if isFKViolation(err) {
			return false, ErrNotFound
		}
		return false, err
	}
	_, _ = res.LastInsertId()
	return true, nil
}
