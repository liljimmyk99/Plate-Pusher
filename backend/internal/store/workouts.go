package store

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// Entry statuses (root AGENTS.md §5).
const (
	EntryPending = "pending"
	EntryDone    = "done"
	EntrySkipped = "skipped"
)

// Segment is one part of a logged set: a weight with reps or seconds.
type Segment struct {
	Weight  int64
	Reps    *int64
	Seconds *int64
	// ToFailure: done until no more were possible; the count may be nil.
	ToFailure bool
}

// LoggedSet is a set as it was done (history; never changed by the plan).
type LoggedSet struct {
	ID          int64
	EntryID     int64
	VariantID   int64
	SetNumber   int64
	RoundNumber *int64
	ClientID    *string
	Segments    []Segment
}

// Entry is one planned or ad-hoc item of a workout.
type Entry struct {
	ID             int64
	WorkoutID      int64
	Position       int64
	Status         string
	AdHoc          bool
	Variant        *Variant
	Superset       *Superset
	SwappedFrom    *Variant
	Notes          *string
	TargetDecision *string
	Sets           []LoggedSet
	LastSets       []LoggedSet
	Prompts        []EntryPrompt
}

// EntryPrompt is a target prompt for one of an entry's variants.
type EntryPrompt struct {
	VariantID    int64
	ExerciseName string
	DisplayName  string
	ShownName    *string
	domain.Prompt
}

// Unanswered reports a prompt still waiting for an answer.
func (e Entry) Unanswered() bool { return len(e.Prompts) > 0 && e.TargetDecision == nil }

// entryPrompts compares each variant of the entry e with what was logged, and
// returns a prompt for each that differs from its target.
func entryPrompts(e Entry) []EntryPrompt {
	var variants []Variant
	switch {
	case e.Variant != nil:
		variants = []Variant{*e.Variant}
	case e.Superset != nil:
		for _, m := range e.Superset.Members {
			variants = append(variants, m.Variant)
		}
	}
	out := []EntryPrompt{}
	for _, v := range variants {
		var sets [][]domain.Seg
		for _, s := range e.Sets {
			if s.VariantID != v.ID {
				continue
			}
			segs := make([]domain.Seg, len(s.Segments))
			for i, g := range s.Segments {
				segs[i] = domain.Seg{Weight: g.Weight, Reps: g.Reps, Seconds: g.Seconds, ToFailure: g.ToFailure}
			}
			sets = append(sets, segs)
		}
		plan := domain.Plan{Style: v.Style, Tracking: v.Tracking, Load: v.Load, Weight: v.TargetWeight, Seconds: v.TargetSeconds}
		for _, st := range v.Steps {
			plan.Steps = append(plan.Steps, st.Weight)
		}
		if p := domain.TargetPrompt(plan, sets); p != nil {
			out = append(out, EntryPrompt{VariantID: v.ID, ExerciseName: v.ExerciseName, DisplayName: v.DisplayName, ShownName: v.ShownName, Prompt: *p})
		}
	}
	return out
}

// Workout is a logged session with its entries and sets.
type Workout struct {
	ID          int64
	RoutineID   *int64
	RoutineName *string
	Date        string
	StartedAt   string
	FinishedAt  *string
	Notes       *string
	Entries     []Entry
}

// Totals are a workout's summary counts.
type Totals struct {
	EntriesDone, EntriesSkipped, Sets, Reps, Volume int64
}

// validDate checks that d is a YYYY-MM-DD calendar date. It returns nil, or a
// validation error on field.
func validDate(field, d string) error {
	if _, err := time.Parse("2006-01-02", d); err != nil || len(d) != 10 {
		return invalid(field, "must be a YYYY-MM-DD date")
	}
	return nil
}

var errWorkoutInProgress = conflict("workout_in_progress", "A workout is already in progress. Finish or discard it first.")

// StartWorkout starts a workout from a routine (one entry per item, in order)
// or empty (routineID nil). Only one workout can be in progress. ctx cancels
// the work, db is the database and userID is the signed-in user. date is the
// user's local day, YYYY-MM-DD. It returns the new workout, a validation
// error, or 409 workout_in_progress.
func StartWorkout(ctx context.Context, db *sql.DB, userID int64, routineID *int64, date string) (Workout, error) {
	if err := validDate("date", date); err != nil {
		return Workout{}, err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Workout{}, err
	}
	defer tx.Rollback()
	if busy, err := exists(ctx, tx, `SELECT 1 FROM workouts WHERE user_id = ? AND finished_at IS NULL`, userID); err != nil {
		return Workout{}, err
	} else if busy {
		return Workout{}, errWorkoutInProgress
	}
	var name *string
	if routineID != nil {
		var n string
		err := tx.QueryRowContext(ctx, `SELECT name FROM routines WHERE id = ? AND user_id = ?`, *routineID, userID).Scan(&n)
		if errors.Is(err, sql.ErrNoRows) {
			return Workout{}, invalid("routine_id", "is not one of your routines")
		}
		if err != nil {
			return Workout{}, err
		}
		name = &n
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO workouts (user_id, routine_id, routine_name, date, started_at) VALUES (?, ?, ?, ?, ?)`,
		userID, routineID, name, date, nowTS())
	if isUniqueViolation(err) {
		return Workout{}, errWorkoutInProgress
	}
	if err != nil {
		return Workout{}, err
	}
	id, _ := res.LastInsertId()
	if routineID != nil {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO workout_entries (workout_id, user_id, position, variant_id, superset_id)
			 SELECT ?, user_id, position, variant_id, superset_id FROM routine_items
			  WHERE routine_id = ? AND user_id = ? ORDER BY position`, id, *routineID, userID); err != nil {
			return Workout{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Workout{}, err
	}
	return GetWorkout(ctx, db, userID, id)
}

// CurrentWorkout returns the workout in progress, or nil when there is none.
// ctx cancels the work, db is the database and userID is the signed-in user.
func CurrentWorkout(ctx context.Context, db *sql.DB, userID int64) (*Workout, error) {
	var id int64
	err := db.QueryRowContext(ctx, `SELECT id FROM workouts WHERE user_id = ? AND finished_at IS NULL`, userID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	w, err := GetWorkout(ctx, db, userID, id)
	if err != nil {
		return nil, err
	}
	return &w, nil
}

// GetWorkout returns the user's workout with this id, its entries and every
// logged set, or ErrNotFound. ctx cancels the query, q is the database or a
// transaction, and userID is the owner.
func GetWorkout(ctx context.Context, q queryer, userID, id int64) (Workout, error) {
	var w Workout
	var rid sql.NullInt64
	var rname, fin, notes sql.NullString
	err := q.QueryRowContext(ctx,
		`SELECT id, routine_id, routine_name, date, started_at, finished_at, notes FROM workouts WHERE id = ? AND user_id = ?`,
		id, userID).Scan(&w.ID, &rid, &rname, &w.Date, &w.StartedAt, &fin, &notes)
	if errors.Is(err, sql.ErrNoRows) {
		return Workout{}, ErrNotFound
	}
	if err != nil {
		return Workout{}, err
	}
	w.RoutineID, w.RoutineName, w.FinishedAt, w.Notes = nullInt(rid), nullStr(rname), nullStr(fin), nullStr(notes)
	w.Entries, err = loadEntries(ctx, q, userID, w.ID)
	return w, err
}

// loadEntries returns the entries of the workout workoutID with their plan,
// sets, "last time" sets and target prompts, in order. ctx cancels the query,
// q is the database or a transaction, and userID is the owner.
func loadEntries(ctx context.Context, q queryer, userID, workoutID int64) ([]Entry, error) {
	rows, err := q.QueryContext(ctx,
		`SELECT id, position, status, ad_hoc, variant_id, superset_id, swapped_from_variant_id, notes, target_decision
		   FROM workout_entries WHERE workout_id = ? AND user_id = ? ORDER BY position`, workoutID, userID)
	if err != nil {
		return nil, err
	}
	type raw struct {
		e             Entry
		vid, sid, swp sql.NullInt64
	}
	var raws []raw
	var variantIDs, supersetIDs []any
	for rows.Next() {
		var r raw
		var notes, dec sql.NullString
		if err := rows.Scan(&r.e.ID, &r.e.Position, &r.e.Status, &r.e.AdHoc, &r.vid, &r.sid, &r.swp, &notes, &dec); err != nil {
			rows.Close()
			return nil, err
		}
		r.e.WorkoutID = workoutID
		r.e.Notes, r.e.TargetDecision = nullStr(notes), nullStr(dec)
		r.e.Sets, r.e.LastSets = []LoggedSet{}, []LoggedSet{}
		if r.vid.Valid {
			variantIDs = append(variantIDs, r.vid.Int64)
		}
		if r.swp.Valid {
			variantIDs = append(variantIDs, r.swp.Int64)
		}
		if r.sid.Valid {
			supersetIDs = append(supersetIDs, r.sid.Int64)
		}
		raws = append(raws, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := make([]Entry, 0, len(raws))
	if len(raws) == 0 {
		return out, nil
	}
	variants := map[int64]Variant{}
	if len(variantIDs) > 0 {
		vs, err := loadVariants(ctx, q, userID, `AND v.id IN (`+placeholders(len(variantIDs))+`)`, variantIDs...)
		if err != nil {
			return nil, err
		}
		for _, v := range vs {
			variants[v.ID] = v
		}
	}
	supersets := map[int64]Superset{}
	if len(supersetIDs) > 0 {
		ss, err := loadSupersets(ctx, q, userID, `AND s.id IN (`+placeholders(len(supersetIDs))+`)`, supersetIDs...)
		if err != nil {
			return nil, err
		}
		for _, s := range ss {
			supersets[s.ID] = s
		}
	}
	idx := map[int64]int{}
	for _, r := range raws {
		e := r.e
		if r.vid.Valid {
			v := variants[r.vid.Int64]
			e.Variant = &v
		}
		if r.sid.Valid {
			s := supersets[r.sid.Int64]
			e.Superset = &s
		}
		if r.swp.Valid {
			v := variants[r.swp.Int64]
			e.SwappedFrom = &v
		}
		idx[e.ID] = len(out)
		out = append(out, e)
	}
	sets, err := loadSets(ctx, q, userID, `we.workout_id = ?`, workoutID)
	if err != nil {
		return nil, err
	}
	for _, s := range sets {
		if i, ok := idx[s.EntryID]; ok {
			out[i].Sets = append(out[i].Sets, s)
		}
	}
	if err := fillLastSets(ctx, q, userID, workoutID, out); err != nil {
		return nil, err
	}
	for i := range out {
		out[i].Prompts = entryPrompts(out[i])
	}
	return out, nil
}

// loadSets returns logged sets (with segments) whose entry matches where,
// ordered by entry, round, then set. ctx cancels the query, q is the database
// or a transaction, and userID is the owner. where is a constant condition on
// we (the workout_entries alias) and s, and args are its arguments.
func loadSets(ctx context.Context, q queryer, userID int64, where string, args ...any) ([]LoggedSet, error) {
	rows, err := q.QueryContext(ctx,
		`SELECT s.id, s.entry_id, s.variant_id, s.set_number, s.round_number, s.client_id,
		        g.position, g.weight, g.reps, g.seconds, g.to_failure
		   FROM logged_sets s JOIN workout_entries we ON we.id = s.entry_id
		   LEFT JOIN set_segments g ON g.logged_set_id = s.id
		   LEFT JOIN superset_members m ON m.superset_id = we.superset_id AND m.variant_id = s.variant_id
		  WHERE s.user_id = ? AND `+where+`
		  ORDER BY s.entry_id, coalesce(s.round_number, s.set_number), coalesce(m.position, 0), s.variant_id, s.set_number, g.position`,
		append([]any{userID}, args...)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LoggedSet{}
	idx := map[int64]int{}
	for rows.Next() {
		var s LoggedSet
		var round sql.NullInt64
		var client sql.NullString
		var pos, weight, reps, secs, fail sql.NullInt64
		if err := rows.Scan(&s.ID, &s.EntryID, &s.VariantID, &s.SetNumber, &round, &client, &pos, &weight, &reps, &secs, &fail); err != nil {
			return nil, err
		}
		i, ok := idx[s.ID]
		if !ok {
			s.RoundNumber, s.ClientID = nullInt(round), nullStr(client)
			s.Segments = []Segment{}
			i = len(out)
			idx[s.ID] = i
			out = append(out, s)
		}
		if pos.Valid {
			out[i].Segments = append(out[i].Segments, Segment{Weight: weight.Int64, Reps: nullInt(reps), Seconds: nullInt(secs), ToFailure: fail.Int64 == 1})
		}
	}
	return out, rows.Err()
}

// fillLastSets sets the LastSets of each of entries: the sets of the most
// recent finished workout other than workoutID with an entry for the same
// variant or superset that has logged sets. ctx cancels the query, q is the
// database or a transaction, and userID is the owner. It returns the first
// read error.
func fillLastSets(ctx context.Context, q queryer, userID, workoutID int64, entries []Entry) error {
	for i := range entries {
		e := &entries[i]
		col, ref := "we.variant_id", int64(0)
		switch {
		case e.Variant != nil:
			ref = e.Variant.ID
		case e.Superset != nil:
			col, ref = "we.superset_id", e.Superset.ID
		default:
			continue
		}
		var lastEntry int64
		err := q.QueryRowContext(ctx,
			`SELECT we.id FROM workout_entries we JOIN workouts w ON w.id = we.workout_id
			  WHERE we.user_id = ? AND `+col+` = ? AND w.id <> ? AND w.finished_at IS NOT NULL
			    AND EXISTS (SELECT 1 FROM logged_sets s WHERE s.entry_id = we.id)
			  ORDER BY w.date DESC, w.finished_at DESC, we.position DESC LIMIT 1`, userID, ref, workoutID).Scan(&lastEntry)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		sets, err := loadSets(ctx, q, userID, `we.id = ?`, lastEntry)
		if err != nil {
			return err
		}
		e.LastSets = sets
	}
	return nil
}

// workoutState returns whether the user's workout with this id is finished, or
// ErrNotFound. ctx cancels the query, q is the database or a transaction, and
// userID is the owner.
func workoutState(ctx context.Context, q queryer, userID, id int64) (finished bool, err error) {
	var fin sql.NullString
	err = q.QueryRowContext(ctx, `SELECT finished_at FROM workouts WHERE id = ? AND user_id = ?`, id, userID).Scan(&fin)
	if errors.Is(err, sql.ErrNoRows) {
		return false, ErrNotFound
	}
	return fin.Valid, err
}

// FinishWorkout finishes the workout in progress: pending entries with sets
// become done and the rest skipped. It returns the workout and its totals. ctx
// cancels the work, db is the database, userID is the signed-in user and id is
// the workout. It returns ErrNotFound, or 409 workout_finished when it already
// is.
func FinishWorkout(ctx context.Context, db *sql.DB, userID, id int64) (Workout, Totals, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Workout{}, Totals{}, err
	}
	defer tx.Rollback()
	finished, err := workoutState(ctx, tx, userID, id)
	if err != nil {
		return Workout{}, Totals{}, err
	}
	if finished {
		return Workout{}, Totals{}, conflict("workout_finished", "This workout is already finished.")
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE workout_entries SET status = CASE WHEN EXISTS (SELECT 1 FROM logged_sets s WHERE s.entry_id = workout_entries.id)
		                                          THEN 'done' ELSE 'skipped' END
		  WHERE workout_id = ? AND user_id = ? AND status = 'pending'`, id, userID); err != nil {
		return Workout{}, Totals{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE workouts SET finished_at = ? WHERE id = ? AND user_id = ?`, nowTS(), id, userID); err != nil {
		return Workout{}, Totals{}, err
	}
	if err := tx.Commit(); err != nil {
		return Workout{}, Totals{}, err
	}
	w, err := GetWorkout(ctx, db, userID, id)
	if err != nil {
		return Workout{}, Totals{}, err
	}
	return w, TotalsOf(w), nil
}

// TotalsOf returns the done and skipped entries, sets, reps and volume of the
// workout w (the same rules as segFactsSQL).
func TotalsOf(w Workout) Totals {
	var t Totals
	load := map[int64]string{}
	for _, e := range w.Entries {
		if e.Variant != nil {
			load[e.Variant.ID] = e.Variant.Load
		}
		if e.Superset != nil {
			for _, m := range e.Superset.Members {
				load[m.Variant.ID] = m.Variant.Load
			}
		}
	}
	for _, e := range w.Entries {
		switch e.Status {
		case EntryDone:
			t.EntriesDone++
		case EntrySkipped:
			t.EntriesSkipped++
		}
		for _, s := range e.Sets {
			t.Sets++
			for _, g := range s.Segments {
				if g.Reps != nil {
					t.Reps += *g.Reps
				}
				t.Volume += segmentVolume(load[s.VariantID], g)
			}
		}
	}
	return t
}

// DeleteWorkout discards the workout in progress or deletes a past one with
// its entries and sets. Routines and target loads are never touched. ctx
// cancels the work, db is the database, userID is the signed-in user and id is
// the workout. It returns ErrNotFound when it isn't one of the user's.
func DeleteWorkout(ctx context.Context, db *sql.DB, userID, id int64) error {
	res, err := db.ExecContext(ctx, `DELETE FROM workouts WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// Summary is a finished workout's summary: totals, unanswered target
// prompts and the PRs it set.
type Summary struct {
	Workout    Workout
	Totals     Totals
	Unanswered []Entry
	NewPRs     []PR
}

// summaryOf returns the summary of w, a finished workout of the user's, with
// its totals, unanswered prompts and new PRs. ctx cancels the work, db is the
// database and userID is the signed-in user.
func summaryOf(ctx context.Context, db *sql.DB, userID int64, w Workout) (Summary, error) {
	prs, err := WorkoutPRs(ctx, db, userID, w.ID)
	if err != nil {
		return Summary{}, err
	}
	return Summary{Workout: w, Totals: TotalsOf(w), Unanswered: Unanswered(w), NewPRs: prs}, nil
}

// GetSummary returns a finished workout's summary. ctx cancels the work, db is
// the database, userID is the signed-in user and id is the workout. It returns
// ErrNotFound, or 409 workout_not_finished.
func GetSummary(ctx context.Context, db *sql.DB, userID, id int64) (Summary, error) {
	w, err := GetWorkout(ctx, db, userID, id)
	if err != nil {
		return Summary{}, err
	}
	if w.FinishedAt == nil {
		return Summary{}, conflict("workout_not_finished", "This workout is still in progress.")
	}
	return summaryOf(ctx, db, userID, w)
}

// Unanswered returns the entries of w with target prompts still to answer.
func Unanswered(w Workout) []Entry {
	out := []Entry{}
	for _, e := range w.Entries {
		if e.Unanswered() {
			out = append(out, e)
		}
	}
	return out
}

// DecideTarget answers an entry's target prompt. "update" sets each prompted
// variant's target load to what was logged; "keep" changes nothing. Logged
// sets and schemes are never touched. ctx cancels the work, db is the
// database, and userID, workoutID and entryID name the entry. decision is
// "update" or "keep". It returns the updated entry, ErrNotFound, or 409
// no_target_prompt when there is nothing to answer.
func DecideTarget(ctx context.Context, db *sql.DB, userID, workoutID, entryID int64, decision string) (Entry, error) {
	if decision != "update" && decision != "keep" {
		return Entry{}, invalid("decision", "must be update or keep")
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Entry{}, err
	}
	defer tx.Rollback()
	e, err := GetEntry(ctx, tx, userID, workoutID, entryID)
	if err != nil {
		return Entry{}, err
	}
	if len(e.Prompts) == 0 {
		return Entry{}, conflict("no_target_prompt", "This entry matches its target; there is nothing to update.")
	}
	if decision == "update" {
		now := nowTS()
		for _, p := range e.Prompts {
			switch {
			case p.Style == domain.StyleDrop:
				for i, w := range p.LoggedSteps {
					if _, err := tx.ExecContext(ctx, `UPDATE variant_steps SET target_weight = ? WHERE variant_id = ? AND position = ?`, w, p.VariantID, i+1); err != nil {
						return Entry{}, err
					}
				}
			case p.LoggedSeconds != nil:
				if _, err := tx.ExecContext(ctx, `UPDATE variants SET target_seconds = ? WHERE id = ? AND user_id = ?`, *p.LoggedSeconds, p.VariantID, userID); err != nil {
					return Entry{}, err
				}
			default:
				if _, err := tx.ExecContext(ctx, `UPDATE variants SET target_weight = ? WHERE id = ? AND user_id = ?`, *p.LoggedWeight, p.VariantID, userID); err != nil {
					return Entry{}, err
				}
			}
			if _, err := tx.ExecContext(ctx, `UPDATE variants SET updated_at = ? WHERE id = ?`, now, p.VariantID); err != nil {
				return Entry{}, err
			}
			if err := recordTarget(ctx, tx, p.VariantID); err != nil {
				return Entry{}, err
			}
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE workout_entries SET target_decision = ? WHERE id = ?`, decision, entryID); err != nil {
		return Entry{}, err
	}
	if err := tx.Commit(); err != nil {
		return Entry{}, err
	}
	return GetEntry(ctx, db, userID, workoutID, entryID)
}
