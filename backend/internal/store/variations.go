package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// Variation is one way of doing an exercise. It is unnamed only while it is
// its exercise's only variation.
type Variation struct {
	ID                int64
	ExerciseID        int64
	Name              *string
	ExerciseName      string
	DisplayName       string  // "Exercise · Variation", or the exercise name (displayNameSQL)
	ShownName         *string // the name when the display name shows it
	SortOrder         int64
	Tracking          string
	Load              string
	Archived          bool
	Notes             *string
	ExtraGroupIDs     []int64 // added to the exercise's, in muscle-group order
	EffectiveGroupIDs []int64 // the exercise's plus the extras, in muscle-group order
}

// NewVariation is what CreateVariation needs. Tracking and load default to
// the exercise's first variation's.
type NewVariation struct {
	Name          string
	ExistingName  string // names the existing variation when it is unnamed
	Tracking      string
	Load          string
	Notes         *string
	ExtraGroupIDs []int64
}

// VariationPatch changes only the fields that are set.
type VariationPatch struct {
	NameSet   bool
	Name      *string // nil with NameSet clears (only for an only variation)
	Tracking  *string
	Load      *string
	NotesSet  bool
	Notes     *string // nil with NotesSet clears
	ExtrasSet bool
	Extras    []int64
}

// shownNameSQL returns the SQL for the name of variation va (a table alias)
// when its exercise has two or more unarchived variations, else NULL. With
// displayNameSQL it is the one place the display-name rule lives (root
// AGENTS.md §5); archiving down to one variation hides the survivor's name
// without rewriting anything.
func shownNameSQL(va string) string {
	return `(CASE WHEN (SELECT count(*) FROM variations o WHERE o.exercise_id = ` + va + `.exercise_id AND o.archived = 0) > 1 THEN ` + va + `.name END)`
}

// displayNameSQL returns the SQL for "Exercise · Variation", where e and va
// are the exercise's and variation's table aliases, or for the exercise name
// when the variation's name isn't shown.
func displayNameSQL(e, va string) string {
	return e + `.name || coalesce(' · ' || ` + shownNameSQL(va) + `, '')`
}

var (
	errVariationExists       = conflict("variation_exists", "This exercise already has a variation with this name.")
	errVariationNameRequired = badRequest("variation_name_required", "Every variation needs a name once an exercise has two or more.")
)

// listVariations returns the user's variations matching where, by exercise and
// then order. ctx cancels the query, q is the database or a transaction, and
// userID is the owner. where is a constant "AND …" clause on va and e (or
// empty) and args are its arguments.
func listVariations(ctx context.Context, q queryer, userID int64, where string, args []any) ([]Variation, error) {
	rows, err := q.QueryContext(ctx,
		`SELECT va.id, va.exercise_id, va.name, e.name, `+displayNameSQL("e", "va")+`, `+shownNameSQL("va")+`,
		        va.sort_order, va.tracking, va.load, va.archived, va.notes
		   FROM variations va JOIN exercises e ON e.id = va.exercise_id
		  WHERE va.user_id = ? `+where+` ORDER BY va.exercise_id, va.sort_order, va.id`, append([]any{userID}, args...)...)
	if err != nil {
		return nil, err
	}
	out := []Variation{}
	idx := map[int64]int{}
	for rows.Next() {
		var v Variation
		var name, shown, notes sql.NullString
		if err := rows.Scan(&v.ID, &v.ExerciseID, &name, &v.ExerciseName, &v.DisplayName, &shown,
			&v.SortOrder, &v.Tracking, &v.Load, &v.Archived, &notes); err != nil {
			rows.Close()
			return nil, err
		}
		v.Name, v.ShownName, v.Notes = nullStr(name), nullStr(shown), nullStr(notes)
		v.ExtraGroupIDs, v.EffectiveGroupIDs = []int64{}, []int64{}
		idx[v.ID] = len(out)
		out = append(out, v)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(out) == 0 {
		return out, err
	}
	// Extras skip a group the exercise has since been given; effective groups
	// come from the view.
	groups, err := q.QueryContext(ctx,
		`SELECT f.variation_id, f.muscle_group_id,
		        NOT EXISTS (SELECT 1 FROM variations x JOIN exercise_muscle_groups em ON em.exercise_id = x.exercise_id
		                     WHERE x.id = f.variation_id AND em.muscle_group_id = f.muscle_group_id)
		   FROM variation_effective_muscle_groups f JOIN muscle_groups g ON g.id = f.muscle_group_id
		  WHERE f.user_id = ? ORDER BY g.sort_order, g.id`, userID)
	if err != nil {
		return nil, err
	}
	defer groups.Close()
	for groups.Next() {
		var vid, g int64
		var extra bool
		if err := groups.Scan(&vid, &g, &extra); err != nil {
			return nil, err
		}
		i, ok := idx[vid]
		if !ok {
			continue
		}
		out[i].EffectiveGroupIDs = append(out[i].EffectiveGroupIDs, g)
		if extra {
			out[i].ExtraGroupIDs = append(out[i].ExtraGroupIDs, g)
		}
	}
	return out, groups.Err()
}

// GetVariation returns the user's variation with this id, or ErrNotFound. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner.
func GetVariation(ctx context.Context, q queryer, userID, id int64) (Variation, error) {
	vs, err := listVariations(ctx, q, userID, `AND va.id = ?`, []any{id})
	if err != nil {
		return Variation{}, err
	}
	if len(vs) == 0 {
		return Variation{}, ErrNotFound
	}
	return vs[0], nil
}

// extrasKeep returns the group ids a variation's extras may keep although
// deprecated: own, its current extras, and the groups of its exercise
// exerciseID. ctx cancels the query, q is the database or a transaction, and
// userID is the owner.
func extrasKeep(ctx context.Context, q queryer, userID, exerciseID int64, own []int64) (map[int64]bool, error) {
	keep := map[int64]bool{}
	for _, g := range own {
		keep[g] = true
	}
	rows, err := q.QueryContext(ctx, `SELECT muscle_group_id FROM exercise_muscle_groups WHERE exercise_id = ? AND user_id = ?`, exerciseID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var g int64
		if err := rows.Scan(&g); err != nil {
			return nil, err
		}
		keep[g] = true
	}
	return keep, rows.Err()
}

// CreateVariation adds a variation at the end of the exercise's list. The
// exercise's first variation, when unnamed, is named in the same transaction
// (both names are needed from then on). ctx cancels the work, db is the
// database and userID is the signed-in user. exerciseID is the exercise and n
// the new variation. It returns the variation, ErrNotFound, 409
// variation_exists, or errVariationNameRequired when a name is missing.
func CreateVariation(ctx context.Context, db *sql.DB, userID, exerciseID int64, n NewVariation) (Variation, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Variation{}, err
	}
	defer tx.Rollback()
	id, err := createVariationTx(ctx, tx, userID, exerciseID, n)
	if err != nil {
		return Variation{}, err
	}
	if err := tx.Commit(); err != nil {
		return Variation{}, err
	}
	return GetVariation(ctx, db, userID, id)
}

// createVariationTx is CreateVariation inside the caller's transaction (also
// used by import and share import), returning the new id. ctx cancels the
// work, tx is the caller's transaction and userID is the owner. exerciseID is
// the exercise and n the new variation.
func createVariationTx(ctx context.Context, tx *sql.Tx, userID, exerciseID int64, n NewVariation) (int64, error) {
	ex, err := GetExercise(ctx, tx, userID, exerciseID)
	if err != nil {
		return 0, err
	}
	if strings.TrimSpace(n.Name) == "" {
		return 0, errVariationNameRequired
	}
	name, err := cleanName("name", n.Name)
	if err != nil {
		return 0, err
	}
	first := ex.Variations[0]
	if n.Tracking == "" {
		n.Tracking = first.Tracking
	}
	if n.Load == "" {
		n.Load = first.Load
	}
	tracking, load, err := variationFields(n.Tracking, n.Load)
	if err != nil {
		return 0, err
	}
	notes, err := cleanNotes(n.Notes)
	if err != nil {
		return 0, err
	}
	keep, err := extrasKeep(ctx, tx, userID, exerciseID, nil)
	if err != nil {
		return 0, err
	}
	if err := checkGroups(ctx, tx, userID, "extra_muscle_group_ids", n.ExtraGroupIDs, keep); err != nil {
		return 0, err
	}
	if err := nameExistingTx(ctx, tx, userID, ex, name, n.ExistingName); err != nil {
		return 0, err
	}
	res, err := tx.ExecContext(ctx,
		`INSERT INTO variations (user_id, exercise_id, name, sort_order, tracking, load, notes)
		 VALUES (?, ?, ?, (SELECT coalesce(max(sort_order), 0) + 1 FROM variations WHERE exercise_id = ?), ?, ?, ?)`,
		userID, exerciseID, name, exerciseID, tracking, load, notes)
	if isUniqueViolation(err) {
		return 0, errVariationExists
	}
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	return id, writeExtras(ctx, tx, userID, id, n.ExtraGroupIDs)
}

// RenameVariation renames a variation to name. Logged sets are never touched.
// ctx cancels the work, db is the database, userID is the signed-in user and
// id is the variation. It returns the updated variation, ErrNotFound when it
// isn't one of the user's, or 409 variation_exists.
func RenameVariation(ctx context.Context, db *sql.DB, userID, id int64, name string) (Variation, error) {
	return UpdateVariation(ctx, db, userID, id, VariationPatch{NameSet: true, Name: &name})
}

// UpdateVariation changes a variation's name, tracking, load, notes and extra
// muscle groups. Tracking is locked once it has variants and load once it has
// logged sets. Logged sets are never touched. ctx cancels the work, db is the
// database, userID is the signed-in user and id is the variation and p holds
// the fields to change. It returns the updated variation, ErrNotFound when it
// isn't one of the user's, or 409 tracking_locked, load_locked or
// variation_exists.
func UpdateVariation(ctx context.Context, db *sql.DB, userID, id int64, p VariationPatch) (Variation, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Variation{}, err
	}
	defer tx.Rollback()
	cur, err := GetVariation(ctx, tx, userID, id)
	if err != nil {
		return Variation{}, err
	}
	sets, args := []string{}, []any{}
	if p.NameSet {
		var name *string
		if p.Name != nil {
			n, err := cleanName("name", *p.Name)
			if err != nil {
				return Variation{}, err
			}
			name = &n
		} else if others, err := exists(ctx, tx, `SELECT 1 FROM variations WHERE exercise_id = ? AND id <> ?`, cur.ExerciseID, id); err != nil {
			return Variation{}, err
		} else if others {
			return Variation{}, errVariationNameRequired
		}
		sets, args = append(sets, "name = ?"), append(args, name)
	}
	if p.Tracking != nil && *p.Tracking != cur.Tracking {
		if !validTracking(*p.Tracking) {
			return Variation{}, invalid("tracking", "must be weight_reps or duration")
		}
		if used, err := exists(ctx, tx, `SELECT 1 FROM variants WHERE variation_id = ?`, id); err != nil {
			return Variation{}, err
		} else if used {
			return Variation{}, conflict("tracking_locked", "Tracking can't change once the variation has variants.")
		}
		sets, args = append(sets, "tracking = ?"), append(args, *p.Tracking)
	}
	if p.Load != nil && *p.Load != cur.Load {
		if !validLoad(*p.Load) {
			return Variation{}, invalid("load", "must be weighted, bodyweight or assisted")
		}
		if h, err := variationHasHistory(ctx, tx, id); err != nil {
			return Variation{}, err
		} else if h {
			return Variation{}, conflict("load_locked", "The load type can't change once the variation has logged sets.")
		}
		sets, args = append(sets, "load = ?"), append(args, *p.Load)
	}
	if p.NotesSet {
		notes, err := cleanNotes(p.Notes)
		if err != nil {
			return Variation{}, err
		}
		sets, args = append(sets, "notes = ?"), append(args, notes)
	}
	if len(sets) > 0 {
		_, err := tx.ExecContext(ctx, `UPDATE variations SET `+strings.Join(sets, ", ")+` WHERE id = ? AND user_id = ?`, append(args, id, userID)...)
		if isUniqueViolation(err) {
			return Variation{}, errVariationExists
		}
		if err != nil {
			return Variation{}, err
		}
	}
	if p.ExtrasSet {
		keep, err := extrasKeep(ctx, tx, userID, cur.ExerciseID, cur.ExtraGroupIDs)
		if err != nil {
			return Variation{}, err
		}
		if err := checkGroups(ctx, tx, userID, "extra_muscle_group_ids", p.Extras, keep); err != nil {
			return Variation{}, err
		}
		if err := writeExtras(ctx, tx, userID, id, p.Extras); err != nil {
			return Variation{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Variation{}, err
	}
	return GetVariation(ctx, db, userID, id)
}

// SetVariationArchived archives a variation, or unarchives it when archived is
// false. Always allowed. ctx cancels the work, db is the database, userID is
// the signed-in user and id is the variation. It returns the updated
// variation, or ErrNotFound when it isn't one of the user's.
func SetVariationArchived(ctx context.Context, db *sql.DB, userID, id int64, archived bool) (Variation, error) {
	res, err := db.ExecContext(ctx, `UPDATE variations SET archived = ? WHERE id = ? AND user_id = ?`, archived, id, userID)
	if err != nil {
		return Variation{}, err
	}
	if c, _ := res.RowsAffected(); c == 0 {
		return Variation{}, ErrNotFound
	}
	return GetVariation(ctx, db, userID, id)
}

// ReorderVariations sets the order of the variations of the exercise
// exerciseID; ids must list each once. ctx cancels the work, db is the
// database and userID is the signed-in user. It returns ErrNotFound for an
// unknown exercise, or a validation error for a bad list.
func ReorderVariations(ctx context.Context, db *sql.DB, userID, exerciseID int64, ids []int64) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	ok, err := exists(ctx, tx, `SELECT 1 FROM exercises WHERE id = ? AND user_id = ?`, exerciseID, userID)
	if err != nil {
		return err
	}
	if !ok {
		return ErrNotFound
	}
	if err := reorder(ctx, tx, "variations", "exercise_id = ? AND user_id = ?", []any{exerciseID, userID}, ids); err != nil {
		return err
	}
	return tx.Commit()
}

// DeleteVariation deletes a variation that has no history, isn't used by a
// routine or superset, and isn't the exercise's only one. ctx cancels the
// work, db is the database, userID is the signed-in user and id is the
// variation. It returns ErrNotFound when it isn't one of the user's, or 409
// last_variation, variation_has_history or variation_in_use.
func DeleteVariation(ctx context.Context, db *sql.DB, userID, id int64) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	v, err := GetVariation(ctx, tx, userID, id)
	if errors.Is(err, ErrNotFound) {
		return err
	}
	if err != nil {
		return err
	}
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM variations WHERE exercise_id = ?`, v.ExerciseID).Scan(&n); err != nil {
		return err
	}
	if n <= 1 {
		return conflict("last_variation", "An exercise needs at least one variation. Rename this one instead.")
	}
	if h, err := variationHasHistory(ctx, tx, id); err != nil {
		return err
	} else if h {
		return conflict("variation_has_history", "This variation has logged sets. Archive it instead.")
	}
	used, err := exists(ctx, tx,
		`SELECT 1 FROM variants v WHERE v.variation_id = ? AND (v.superset_id IS NOT NULL
		    OR EXISTS (SELECT 1 FROM routine_items i WHERE i.variant_id = v.id))`, id)
	if err != nil {
		return err
	}
	if used {
		return conflict("variation_in_use", "A routine or superset uses this variation. Remove it there first, or archive it.")
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM variations WHERE id = ? AND user_id = ?`, id, userID); err != nil {
		return err
	}
	return tx.Commit()
}
