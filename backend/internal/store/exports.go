package store

import (
	"context"
	"database/sql"
	"errors"

	"github.com/liljimmyk99/plate-pusher/backend/internal/imports"
)

// Export kinds (the export_log values).
const (
	ExportWorkoutsCSV = "workouts_csv"
	ExportBackupJSON  = "backup_json"
)

// StreamExportEntries calls fn once per workout entry that has logged sets, in
// date order, for the user's finished workouts between from and to (either may
// be empty). It is one query read row by row, so nothing is held in memory but
// the entry being built. It writes nothing. ctx cancels the work, db is the
// database and userID is the signed-in user. It returns the first error, from
// the query or from fn, which stops the export.
func StreamExportEntries(ctx context.Context, db *sql.DB, userID int64, from, to string, fn func(imports.ExportEntry) error) error {
	q := `SELECT w.id, w.date, w.routine_name, e.id, e.notes,
	             s.variant_id, ` + displayNameSQL("ex", "va") + `, va.tracking, va.load, s.set_number,
	             g.weight, g.reps, g.seconds, g.to_failure
	        FROM workouts w
	        JOIN workout_entries e ON e.workout_id = w.id
	        JOIN logged_sets s ON s.entry_id = e.id
	        JOIN set_segments g ON g.logged_set_id = s.id
	        JOIN variants v ON v.id = s.variant_id
	        JOIN exercises ex ON ex.id = v.exercise_id
	        JOIN variations va ON va.id = v.variation_id
	        LEFT JOIN superset_members sm ON sm.superset_id = e.superset_id AND sm.variant_id = s.variant_id
	       WHERE w.user_id = ? AND w.finished_at IS NOT NULL`
	args := []any{userID}
	if from != "" {
		q += ` AND w.date >= ?`
		args = append(args, from)
	}
	if to != "" {
		q += ` AND w.date <= ?`
		args = append(args, to)
	}
	q += ` ORDER BY w.date, w.id, e.position, coalesce(sm.position, 0), s.set_number, g.position`
	rows, err := db.QueryContext(ctx, q, args...)
	if err != nil {
		return err
	}
	defer rows.Close()

	var (
		cur       imports.ExportEntry
		entryID   int64
		variantID int64
		setNumber int64
		open      bool
	)
	flush := func() error {
		if !open {
			return nil
		}
		open = false
		return fn(cur)
	}
	for rows.Next() {
		var (
			wid, eid, vid, setNo, weight int64
			date                         string
			routine, notes               sql.NullString
			name, tracking, load         string
			reps, seconds                sql.NullInt64
			toFailure                    bool
		)
		if err := rows.Scan(&wid, &date, &routine, &eid, &notes, &vid, &name, &tracking, &load, &setNo, &weight, &reps, &seconds, &toFailure); err != nil {
			return err
		}
		_ = wid
		if !open || eid != entryID {
			if err := flush(); err != nil {
				return err
			}
			cur = imports.ExportEntry{Date: date, Routine: routine.String, Notes: notes.String}
			entryID, variantID, setNumber, open = eid, -1, -1, true
		}
		if vid != variantID {
			cur.Members = append(cur.Members, imports.ExportMember{Name: name, Tracking: tracking, Load: load})
			variantID, setNumber = vid, -1
		}
		m := &cur.Members[len(cur.Members)-1]
		if setNo != setNumber {
			m.Sets = append(m.Sets, imports.Set{})
			setNumber = setNo
		}
		set := &m.Sets[len(m.Sets)-1]
		set.Segments = append(set.Segments, imports.Segment{Weight: weight, Reps: reps.Int64, Seconds: seconds.Int64, ToFailure: toFailure})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return flush()
}

// RecordExport remembers that the user made an export of this kind
// (ExportWorkoutsCSV or ExportBackupJSON) just now. Only the kind and the time
// are stored. ctx cancels the work, db is the database and userID is the
// signed-in user. It returns the write's error.
func RecordExport(ctx context.Context, db *sql.DB, userID int64, kind string) error {
	_, err := db.ExecContext(ctx,
		`INSERT INTO export_log (user_id, kind, exported_at) VALUES (?, ?, ?)
		 ON CONFLICT (user_id, kind) DO UPDATE SET exported_at = excluded.exported_at`, userID, kind, nowTS())
	return err
}

// LastExports returns when the CSV and the JSON backup were last exported (nil
// if never). ctx cancels the work, db is the database and userID is the
// signed-in user.
func LastExports(ctx context.Context, db *sql.DB, userID int64) (csv, backup *string, err error) {
	rows, err := db.QueryContext(ctx, `SELECT kind, exported_at FROM export_log WHERE user_id = ?`, userID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var kind, at string
		if err := rows.Scan(&kind, &at); err != nil {
			return nil, nil, err
		}
		switch kind {
		case ExportWorkoutsCSV:
			csv = &at
		case ExportBackupJSON:
			backup = &at
		}
	}
	if err := rows.Err(); err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, nil, err
	}
	return csv, backup, nil
}

// DatabaseSize returns the size in bytes of the database's pages in use (page
// count × page size). The write-ahead log is not counted. ctx cancels the
// query and db is the database.
func DatabaseSize(ctx context.Context, db *sql.DB) (int64, error) {
	var n int64
	err := db.QueryRowContext(ctx, `SELECT (SELECT page_count FROM pragma_page_count) * (SELECT page_size FROM pragma_page_size)`).Scan(&n)
	return n, err
}
