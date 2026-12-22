package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"strconv"
	"strings"
)

// The full JSON backup (use case 17) is the lossless copy of everything a
// user owns. It uses raw integers (hundredths of a pound, seconds) and the
// database ids, which only mean something inside the file. It is written as a
// stream, one workout at a time. Nothing about a password, token or session is
// ever included. Field names follow the spec's Backup schema.

type backupMuscleGroup struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	SortOrder  int64  `json:"sort_order"`
	Deprecated bool   `json:"deprecated"`
}

type backupVariation struct {
	ID            int64   `json:"id"`
	Name          *string `json:"name"`
	SortOrder     int64   `json:"sort_order"`
	Archived      bool    `json:"archived"`
	Tracking      string  `json:"tracking"`
	Load          string  `json:"load"`
	Notes         *string `json:"notes"`
	ExtraGroupIDs []int64 `json:"extra_muscle_group_ids"`
}

type backupStep struct {
	Reps         *int64 `json:"reps"`
	TargetWeight int64  `json:"target_weight"`
	ToFailure    bool   `json:"to_failure"`
}

type backupTarget struct {
	SetAt         string   `json:"set_at"`
	TargetWeight  *int64   `json:"target_weight"`
	TargetSeconds *int64   `json:"target_seconds"`
	StepWeights   *[]int64 `json:"step_weights"`
}

type backupVariant struct {
	ID            int64          `json:"id"`
	VariationID   int64          `json:"variation_id"`
	SupersetID    *int64         `json:"superset_id"`
	Style         string         `json:"style"`
	Sets          int64          `json:"sets"`
	Reps          *int64         `json:"reps"`
	Steps         []backupStep   `json:"steps"`
	TargetWeight  *int64         `json:"target_weight"`
	TargetSeconds *int64         `json:"target_seconds"`
	ToFailure     bool           `json:"to_failure"`
	SchemeKey     string         `json:"scheme_key"`
	Archived      bool           `json:"archived"`
	Targets       []backupTarget `json:"targets"`
}

type backupAlias struct {
	Alias       string `json:"alias"`
	VariationID *int64 `json:"variation_id"`
}

type backupExercise struct {
	ID         int64             `json:"id"`
	Name       string            `json:"name"`
	Archived   bool              `json:"archived"`
	GroupIDs   []int64           `json:"muscle_group_ids"`
	Aliases    []backupAlias     `json:"aliases"`
	Variations []backupVariation `json:"variations"`
	Variants   []backupVariant   `json:"variants"`
}

type backupSuperset struct {
	ID               int64   `json:"id"`
	Name             *string `json:"name"`
	Archived         bool    `json:"archived"`
	MemberVariantIDs []int64 `json:"member_variant_ids"`
}

type backupRoutineGroup struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	SortOrder int64  `json:"sort_order"`
}

type backupRoutineItem struct {
	VariantID  *int64 `json:"variant_id"`
	SupersetID *int64 `json:"superset_id"`
}

type backupRoutine struct {
	ID        int64               `json:"id"`
	GroupID   *int64              `json:"group_id"`
	Name      string              `json:"name"`
	SortOrder int64               `json:"sort_order"`
	Notes     *string             `json:"notes"`
	CreatedAt string              `json:"created_at"`
	UpdatedAt string              `json:"updated_at"`
	Items     []backupRoutineItem `json:"items"`
}

type backupSegment struct {
	Position  int64  `json:"position"`
	Weight    int64  `json:"weight"`
	Reps      *int64 `json:"reps"`
	Seconds   *int64 `json:"seconds"`
	ToFailure bool   `json:"to_failure"`
}

type backupSet struct {
	ID          int64           `json:"id"`
	VariantID   int64           `json:"variant_id"`
	SetNumber   int64           `json:"set_number"`
	RoundNumber *int64          `json:"round_number"`
	Segments    []backupSegment `json:"segments"`
}

type backupEntry struct {
	ID                   int64       `json:"id"`
	Position             int64       `json:"position"`
	Status               string      `json:"status"`
	VariantID            *int64      `json:"variant_id"`
	SupersetID           *int64      `json:"superset_id"`
	SwappedFromVariantID *int64      `json:"swapped_from_variant_id"`
	AdHoc                bool        `json:"ad_hoc"`
	Notes                *string     `json:"notes"`
	TargetDecision       *string     `json:"target_decision"`
	Sets                 []backupSet `json:"sets"`
}

type backupWorkout struct {
	ID          int64         `json:"id"`
	RoutineID   *int64        `json:"routine_id"`
	RoutineName *string       `json:"routine_name"`
	Date        string        `json:"date"`
	StartedAt   string        `json:"started_at"`
	FinishedAt  *string       `json:"finished_at"`
	Notes       *string       `json:"notes"`
	ImportID    *int64        `json:"import_id"`
	Entries     []backupEntry `json:"entries"`
}

// jsonStream writes JSON values with commas where they belong.
type jsonStream struct {
	w   io.Writer
	enc *json.Encoder
	err error
}

// newJSONStream returns a stream that writes JSON pieces to w.
func newJSONStream(w io.Writer) *jsonStream {
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	return &jsonStream{w: w, enc: enc}
}

// raw writes s as it is, unless an earlier write failed. The error is kept in
// j.err.
func (j *jsonStream) raw(s string) {
	if j.err == nil {
		_, j.err = io.WriteString(j.w, s)
	}
}

// value writes v as JSON, unless an earlier write failed. The error is kept in
// j.err.
func (j *jsonStream) value(v any) {
	if j.err == nil {
		j.err = j.enc.Encode(v) // appends a newline, which JSON allows between tokens
	}
}

// WriteBackup streams the user's full backup to w. It reads from one snapshot
// (a single read transaction), writes nothing to the database, and never holds
// more than one workout in memory. ctx cancels the work, db is the database
// and userID is the signed-in user. It returns the first read or write error;
// w then holds an incomplete file.
func WriteBackup(ctx context.Context, db *sql.DB, userID int64, w io.Writer) error {
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	j := newJSONStream(w)

	j.raw(`{"version":2,"exported_at":`)
	j.value(nowTS())

	j.raw(`,"muscle_groups":`)
	mgs, err := backupMuscleGroups(ctx, tx, userID)
	if err != nil {
		return err
	}
	j.value(mgs)

	j.raw(`,"exercises":`)
	exs, err := backupExercises(ctx, tx, userID)
	if err != nil {
		return err
	}
	j.value(exs)

	j.raw(`,"supersets":`)
	sups, err := backupSupersets(ctx, tx, userID)
	if err != nil {
		return err
	}
	j.value(sups)

	j.raw(`,"routine_groups":`)
	rgs, err := backupRoutineGroups(ctx, tx, userID)
	if err != nil {
		return err
	}
	j.value(rgs)

	j.raw(`,"routines":`)
	rts, err := backupRoutines(ctx, tx, userID)
	if err != nil {
		return err
	}
	j.value(rts)

	j.raw(`,"workouts":[`)
	if j.err != nil {
		return j.err
	}
	first := true
	err = eachBackupWorkout(ctx, tx, userID, func(wk backupWorkout) error {
		if !first {
			j.raw(",")
		}
		first = false
		j.value(wk)
		return j.err
	})
	if err != nil {
		return err
	}
	j.raw("]}\n")
	return j.err
}

// backupMuscleGroups returns the user's muscle groups in their order,
// deprecated ones included. ctx cancels the query, q is the database or a
// transaction, and userID is the owner.
func backupMuscleGroups(ctx context.Context, q queryer, userID int64) ([]backupMuscleGroup, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, name, sort_order, deprecated FROM muscle_groups WHERE user_id = ? ORDER BY sort_order, id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []backupMuscleGroup{}
	for rows.Next() {
		var m backupMuscleGroup
		if err := rows.Scan(&m.ID, &m.Name, &m.SortOrder, &m.Deprecated); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// backupExercises returns the user's exercises, archived ones included, each
// with its muscle groups, aliases, variations, and variants with their steps
// and target history. ctx cancels the query, q is the database or a
// transaction, and userID is the owner.
func backupExercises(ctx context.Context, q queryer, userID int64) ([]backupExercise, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, name, archived FROM exercises WHERE user_id = ? ORDER BY id`, userID)
	if err != nil {
		return nil, err
	}
	out := []backupExercise{}
	idx := map[int64]int{}
	for rows.Next() {
		var e backupExercise
		if err := rows.Scan(&e.ID, &e.Name, &e.Archived); err != nil {
			rows.Close()
			return nil, err
		}
		e.GroupIDs, e.Aliases, e.Variations, e.Variants = []int64{}, []backupAlias{}, []backupVariation{}, []backupVariant{}
		idx[e.ID] = len(out)
		out = append(out, e)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Groups, aliases and variations, each one query for all exercises.
	if err := each(ctx, q, `SELECT exercise_id, muscle_group_id FROM exercise_muscle_groups WHERE user_id = ? ORDER BY exercise_id, rowid`, userID,
		func(sc func(...any) error) error {
			var eid, mg int64
			if err := sc(&eid, &mg); err != nil {
				return err
			}
			e := &out[idx[eid]]
			e.GroupIDs = append(e.GroupIDs, mg)
			return nil
		}); err != nil {
		return nil, err
	}
	if err := each(ctx, q, `SELECT exercise_id, alias, variation_id FROM exercise_aliases WHERE user_id = ? ORDER BY id`, userID,
		func(sc func(...any) error) error {
			var eid int64
			var a backupAlias
			var vid sql.NullInt64
			if err := sc(&eid, &a.Alias, &vid); err != nil {
				return err
			}
			a.VariationID = nullInt(vid)
			e := &out[idx[eid]]
			e.Aliases = append(e.Aliases, a)
			return nil
		}); err != nil {
		return nil, err
	}
	vpos := map[int64][2]int{} // variation id → (exercise index, variation index)
	if err := each(ctx, q, `SELECT exercise_id, id, name, sort_order, archived, tracking, load, notes FROM variations WHERE user_id = ? ORDER BY exercise_id, sort_order, id`, userID,
		func(sc func(...any) error) error {
			var eid int64
			var v backupVariation
			var name, notes sql.NullString
			if err := sc(&eid, &v.ID, &name, &v.SortOrder, &v.Archived, &v.Tracking, &v.Load, &notes); err != nil {
				return err
			}
			v.Name, v.Notes, v.ExtraGroupIDs = nullStr(name), nullStr(notes), []int64{}
			e := &out[idx[eid]]
			vpos[v.ID] = [2]int{idx[eid], len(e.Variations)}
			e.Variations = append(e.Variations, v)
			return nil
		}); err != nil {
		return nil, err
	}
	// Extras: a variation's own groups its exercise doesn't already have.
	if err := each(ctx, q, `SELECT m.variation_id, m.muscle_group_id FROM variation_muscle_groups m JOIN variations va ON va.id = m.variation_id
		  WHERE m.user_id = ? AND m.muscle_group_id NOT IN (SELECT muscle_group_id FROM exercise_muscle_groups x WHERE x.exercise_id = va.exercise_id)
		  ORDER BY m.variation_id, m.rowid`, userID,
		func(sc func(...any) error) error {
			var vid, g int64
			if err := sc(&vid, &g); err != nil {
				return err
			}
			p := vpos[vid]
			v := &out[p[0]].Variations[p[1]]
			v.ExtraGroupIDs = append(v.ExtraGroupIDs, g)
			return nil
		}); err != nil {
		return nil, err
	}

	// Variants with their steps and target history.
	vidx := map[int64][2]int{} // variant id → (exercise index, variant index)
	if err := each(ctx, q,
		`SELECT exercise_id, id, variation_id, superset_id, style, sets, reps, target_weight, target_seconds, to_failure, scheme_key, archived
		   FROM variants WHERE user_id = ? ORDER BY exercise_id, id`, userID,
		func(sc func(...any) error) error {
			var eid int64
			var v backupVariant
			var sup, reps, tw, ts sql.NullInt64
			if err := sc(&eid, &v.ID, &v.VariationID, &sup, &v.Style, &v.Sets, &reps, &tw, &ts, &v.ToFailure, &v.SchemeKey, &v.Archived); err != nil {
				return err
			}
			v.SupersetID, v.Reps, v.TargetWeight, v.TargetSeconds = nullInt(sup), nullInt(reps), nullInt(tw), nullInt(ts)
			v.Steps, v.Targets = []backupStep{}, []backupTarget{}
			e := &out[idx[eid]]
			vidx[v.ID] = [2]int{idx[eid], len(e.Variants)}
			e.Variants = append(e.Variants, v)
			return nil
		}); err != nil {
		return nil, err
	}
	if err := each(ctx, q,
		`SELECT s.variant_id, s.reps, s.target_weight, s.to_failure FROM variant_steps s JOIN variants v ON v.id = s.variant_id
		  WHERE v.user_id = ? ORDER BY s.variant_id, s.position`, userID,
		func(sc func(...any) error) error {
			var vid int64
			var st backupStep
			var reps sql.NullInt64
			if err := sc(&vid, &reps, &st.TargetWeight, &st.ToFailure); err != nil {
				return err
			}
			st.Reps = nullInt(reps)
			p := vidx[vid]
			v := &out[p[0]].Variants[p[1]]
			v.Steps = append(v.Steps, st)
			return nil
		}); err != nil {
		return nil, err
	}
	if err := each(ctx, q,
		`SELECT variant_id, set_at, target_weight, target_seconds, step_weights FROM variant_targets WHERE user_id = ? ORDER BY variant_id, set_at, id`, userID,
		func(sc func(...any) error) error {
			var vid int64
			var t backupTarget
			var tw, ts sql.NullInt64
			var sw sql.NullString
			if err := sc(&vid, &t.SetAt, &tw, &ts, &sw); err != nil {
				return err
			}
			t.TargetWeight, t.TargetSeconds = nullInt(tw), nullInt(ts)
			if sw.Valid {
				ws := []int64{}
				for _, part := range strings.Split(sw.String, ",") {
					if n, err := strconv.ParseInt(part, 10, 64); err == nil {
						ws = append(ws, n)
					}
				}
				t.StepWeights = &ws
			}
			p := vidx[vid]
			v := &out[p[0]].Variants[p[1]]
			v.Targets = append(v.Targets, t)
			return nil
		}); err != nil {
		return nil, err
	}
	return out, nil
}

// each runs a query and calls fn for every row, with a scan function. ctx
// cancels the query, q is the database or a transaction, and userID is the
// only argument of query. It returns the first error, from the query or from
// fn, which stops the loop.
func each(ctx context.Context, q queryer, query string, userID int64, fn func(scan func(...any) error) error) error {
	rows, err := q.QueryContext(ctx, query, userID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := fn(rows.Scan); err != nil {
			return err
		}
	}
	return rows.Err()
}

// backupSupersets returns the user's supersets, archived ones included, with
// their members' variant ids in order. ctx cancels the query, q is the
// database or a transaction, and userID is the owner.
func backupSupersets(ctx context.Context, q queryer, userID int64) ([]backupSuperset, error) {
	out := []backupSuperset{}
	idx := map[int64]int{}
	if err := each(ctx, q, `SELECT id, name, archived FROM supersets WHERE user_id = ? ORDER BY id`, userID, func(sc func(...any) error) error {
		var s backupSuperset
		var name sql.NullString
		if err := sc(&s.ID, &name, &s.Archived); err != nil {
			return err
		}
		s.Name, s.MemberVariantIDs = nullStr(name), []int64{}
		idx[s.ID] = len(out)
		out = append(out, s)
		return nil
	}); err != nil {
		return nil, err
	}
	err := each(ctx, q, `SELECT superset_id, variant_id FROM superset_members WHERE user_id = ? ORDER BY superset_id, position`, userID, func(sc func(...any) error) error {
		var sid, vid int64
		if err := sc(&sid, &vid); err != nil {
			return err
		}
		s := &out[idx[sid]]
		s.MemberVariantIDs = append(s.MemberVariantIDs, vid)
		return nil
	})
	return out, err
}

// backupRoutineGroups returns the user's routine groups in their order. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner.
func backupRoutineGroups(ctx context.Context, q queryer, userID int64) ([]backupRoutineGroup, error) {
	out := []backupRoutineGroup{}
	err := each(ctx, q, `SELECT id, name, sort_order FROM routine_groups WHERE user_id = ? ORDER BY sort_order, id`, userID, func(sc func(...any) error) error {
		var g backupRoutineGroup
		if err := sc(&g.ID, &g.Name, &g.SortOrder); err != nil {
			return err
		}
		out = append(out, g)
		return nil
	})
	return out, err
}

// backupRoutines returns the user's routines with their items in order. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner.
func backupRoutines(ctx context.Context, q queryer, userID int64) ([]backupRoutine, error) {
	out := []backupRoutine{}
	idx := map[int64]int{}
	if err := each(ctx, q, `SELECT id, group_id, name, sort_order, notes, created_at, updated_at FROM routines WHERE user_id = ? ORDER BY id`, userID, func(sc func(...any) error) error {
		var r backupRoutine
		var gid sql.NullInt64
		var notes sql.NullString
		if err := sc(&r.ID, &gid, &r.Name, &r.SortOrder, &notes, &r.CreatedAt, &r.UpdatedAt); err != nil {
			return err
		}
		r.GroupID, r.Notes, r.Items = nullInt(gid), nullStr(notes), []backupRoutineItem{}
		idx[r.ID] = len(out)
		out = append(out, r)
		return nil
	}); err != nil {
		return nil, err
	}
	err := each(ctx, q, `SELECT routine_id, variant_id, superset_id FROM routine_items WHERE user_id = ? ORDER BY routine_id, position`, userID, func(sc func(...any) error) error {
		var rid int64
		var v, s sql.NullInt64
		if err := sc(&rid, &v, &s); err != nil {
			return err
		}
		r := &out[idx[rid]]
		r.Items = append(r.Items, backupRoutineItem{VariantID: nullInt(v), SupersetID: nullInt(s)})
		return nil
	})
	return out, err
}

// eachBackupWorkout calls fn for every workout (finished or not), oldest
// first, with its entries and sets. ctx cancels the query, q is the database
// or a transaction, and userID is the owner. It returns the first error, from
// a query or from fn, which stops the loop.
func eachBackupWorkout(ctx context.Context, q queryer, userID int64, fn func(backupWorkout) error) error {
	rows, err := q.QueryContext(ctx,
		`SELECT id, routine_id, routine_name, date, started_at, finished_at, notes, import_id FROM workouts WHERE user_id = ? ORDER BY date, id`, userID)
	if err != nil {
		return err
	}
	var ws []backupWorkout
	for rows.Next() {
		var w backupWorkout
		var rid, imp sql.NullInt64
		var rname, fin, notes sql.NullString
		if err := rows.Scan(&w.ID, &rid, &rname, &w.Date, &w.StartedAt, &fin, &notes, &imp); err != nil {
			rows.Close()
			return err
		}
		w.RoutineID, w.RoutineName, w.FinishedAt, w.Notes, w.ImportID = nullInt(rid), nullStr(rname), nullStr(fin), nullStr(notes), nullInt(imp)
		ws = append(ws, w) // only the workout rows (small); entries and sets are read one workout at a time
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, w := range ws {
		entries, err := backupEntries(ctx, q, userID, w.ID)
		if err != nil {
			return err
		}
		w.Entries = entries
		if err := fn(w); err != nil {
			return err
		}
	}
	return nil
}

// backupEntries returns the entries of one workout, in order, with every set
// and segment. ctx cancels the query, q is the database or a transaction, and
// userID is the owner. workoutID is the workout to read.
func backupEntries(ctx context.Context, q queryer, userID, workoutID int64) ([]backupEntry, error) {
	out := []backupEntry{}
	idx := map[int64]int{}
	rows, err := q.QueryContext(ctx,
		`SELECT id, position, status, variant_id, superset_id, swapped_from_variant_id, ad_hoc, notes, target_decision
		   FROM workout_entries WHERE workout_id = ? AND user_id = ? ORDER BY position`, workoutID, userID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var e backupEntry
		var v, s, sw sql.NullInt64
		var notes, dec sql.NullString
		if err := rows.Scan(&e.ID, &e.Position, &e.Status, &v, &s, &sw, &e.AdHoc, &notes, &dec); err != nil {
			rows.Close()
			return nil, err
		}
		e.VariantID, e.SupersetID, e.SwappedFromVariantID, e.Notes, e.TargetDecision = nullInt(v), nullInt(s), nullInt(sw), nullStr(notes), nullStr(dec)
		e.Sets = []backupSet{}
		idx[e.ID] = len(out)
		out = append(out, e)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	srows, err := q.QueryContext(ctx,
		`SELECT s.entry_id, s.id, s.variant_id, s.set_number, s.round_number, g.position, g.weight, g.reps, g.seconds, g.to_failure
		   FROM logged_sets s JOIN workout_entries e ON e.id = s.entry_id
		   JOIN set_segments g ON g.logged_set_id = s.id
		  WHERE e.workout_id = ? AND s.user_id = ? ORDER BY s.entry_id, s.id, g.position`, workoutID, userID)
	if err != nil {
		return nil, err
	}
	defer srows.Close()
	var lastSet int64 = -1
	for srows.Next() {
		var eid, sid, vid, num int64
		var round, reps, secs sql.NullInt64
		var seg backupSegment
		if err := srows.Scan(&eid, &sid, &vid, &num, &round, &seg.Position, &seg.Weight, &reps, &secs, &seg.ToFailure); err != nil {
			return nil, err
		}
		seg.Reps, seg.Seconds = nullInt(reps), nullInt(secs)
		e := &out[idx[eid]]
		if sid != lastSet {
			e.Sets = append(e.Sets, backupSet{ID: sid, VariantID: vid, SetNumber: num, RoundNumber: nullInt(round), Segments: []backupSegment{}})
			lastSet = sid
		}
		s := &e.Sets[len(e.Sets)-1]
		s.Segments = append(s.Segments, seg)
	}
	return out, srows.Err()
}
