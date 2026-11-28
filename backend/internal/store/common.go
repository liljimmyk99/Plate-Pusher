package store

import (
	"context"
	"database/sql"
	"strings"
	"time"
)

// queryer is what read helpers need; *sql.DB and *sql.Tx both satisfy it.
type queryer interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func nowTS() string { return formatTS(time.Now()) }

// cleanName trims a name and checks it is present and not too long.
func cleanName(field, name string) (string, error) {
	n := strings.TrimSpace(name)
	if n == "" {
		return "", invalid(field, "is required")
	}
	if len([]rune(n)) > 80 {
		return "", invalid(field, "is at most 80 characters")
	}
	return n, nil
}

// optText trims an optional text; empty becomes nil.
func optText(p *string) *string {
	if p == nil {
		return nil
	}
	t := strings.TrimSpace(*p)
	if t == "" {
		return nil
	}
	return &t
}

func nullStr(n sql.NullString) *string {
	if !n.Valid {
		return nil
	}
	s := n.String
	return &s
}

func nullInt(n sql.NullInt64) *int64 {
	if !n.Valid {
		return nil
	}
	v := n.Int64
	return &v
}

// exists runs a SELECT EXISTS(...) query.
func exists(ctx context.Context, q queryer, query string, args ...any) (bool, error) {
	var ok bool
	err := q.QueryRowContext(ctx, `SELECT EXISTS (`+query+`)`, args...).Scan(&ok)
	return ok, err
}

// reorder sets sort_order 1..n on table rows listed in ids, which must be
// exactly the set selected by scope (a WHERE clause with its args).
func reorder(ctx context.Context, tx *sql.Tx, table, scope string, scopeArgs []any, ids []int64) error {
	rows, err := tx.QueryContext(ctx, `SELECT id FROM `+table+` WHERE `+scope, scopeArgs...)
	if err != nil {
		return err
	}
	have := map[int64]bool{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		have[id] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	if len(ids) != len(have) {
		return invalid("ids", "must list every item exactly once")
	}
	seen := map[int64]bool{}
	for _, id := range ids {
		if !have[id] || seen[id] {
			return invalid("ids", "must list every item exactly once")
		}
		seen[id] = true
	}
	for i, id := range ids {
		if _, err := tx.ExecContext(ctx, `UPDATE `+table+` SET sort_order = ? WHERE id = ?`, i+1, id); err != nil {
			return err
		}
	}
	return nil
}

// History checks (root AGENTS.md §10, "History checks before M2"). A row has
// history when any workout used it: a logged set, a workout entry, or a
// swapped entry's planned variant. Triggers in migration 0003 are the safety
// net behind these checks.
const variantHistorySQL = `SELECT 1 FROM logged_sets s WHERE s.variant_id = v.id
	UNION ALL SELECT 1 FROM workout_entries e WHERE e.variant_id = v.id OR e.swapped_from_variant_id = v.id`

func exerciseHasHistory(ctx context.Context, q queryer, exerciseID int64) (bool, error) {
	return exists(ctx, q, `SELECT 1 FROM variants v WHERE v.exercise_id = ? AND EXISTS (`+variantHistorySQL+`)`, exerciseID)
}

func variationHasHistory(ctx context.Context, q queryer, variationID int64) (bool, error) {
	return exists(ctx, q, `SELECT 1 FROM variants v WHERE v.variation_id = ? AND EXISTS (`+variantHistorySQL+`)`, variationID)
}

func variantHasHistory(ctx context.Context, q queryer, variantID int64) (bool, error) {
	return exists(ctx, q, `SELECT 1 FROM variants v WHERE v.id = ? AND EXISTS (`+variantHistorySQL+`)`, variantID)
}

func supersetHasHistory(ctx context.Context, q queryer, supersetID int64) (bool, error) {
	return exists(ctx, q, `SELECT 1 FROM workout_entries e WHERE e.superset_id = ?
		UNION ALL SELECT 1 FROM logged_sets s JOIN variants v ON v.id = s.variant_id WHERE v.superset_id = ?`, supersetID, supersetID)
}
