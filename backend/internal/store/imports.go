package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"sort"
	"strings"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
	"github.com/liljimmyk99/plate-pusher/backend/internal/imports"
)

// Import statuses.
const (
	ImportReview   = "review"
	ImportImported = "imported"
	ImportUndone   = "undone"
)

// Resolution actions for an imported name.
const (
	ResolveSame = "same"
	ResolveNew  = "new"
)

// Warnings about a matched exercise (the spec's ImportWarning).
const (
	WarnTracking   = "tracking_mismatch"
	WarnAssist     = "assist_mismatch"
	WarnBodyweight = "bodyweight_mismatch"
)

// ImportSummary is an import's row in the imports table.
type ImportSummary struct {
	ID               int64
	FileName         string
	Format           string
	Status           string
	CreatedAt        string
	Workouts         int64
	Entries          int64
	Sets             int64
	ProblemRows      int64
	ExercisesCreated int64
	AliasesCreated   int64
	RoutinesCreated  int64
	SkippedRows      int64 // left out during review
}

// ImportStored is an import with its parsed rows.
type ImportStored struct {
	ImportSummary
	HasDates bool
	Rows     []imports.Parsed
	// DateHint (MM-DD) and RoutineHint come from a pasted title line.
	DateHint    string
	RoutineHint string
	// Pasted: the rows came from pasted text (its Amount rule applies to edits).
	Pasted bool
}

// importPayload is what imports.payload holds.
type importPayload struct {
	Rows        []imports.Parsed `json:"rows"`
	DateHint    string           `json:"date_hint,omitempty"`
	RoutineHint string           `json:"routine_hint,omitempty"`
	Pasted      bool             `json:"pasted,omitempty"`
}

// pastedFileName is the name a pasted import is listed under. Reviews made
// before the payload kept Pasted are recognised by it.
const pastedFileName = "Pasted text"

const importCols = `id, file_name, format, status, created_at, workouts, entries, sets, problem_rows, exercises_created, aliases_created, routines_created, skipped_rows`

// scanImportSummary returns the import read from sc, a row selecting
// importCols.
func scanImportSummary(sc interface{ Scan(...any) error }) (ImportSummary, error) {
	var s ImportSummary
	err := sc.Scan(&s.ID, &s.FileName, &s.Format, &s.Status, &s.CreatedAt, &s.Workouts, &s.Entries, &s.Sets,
		&s.ProblemRows, &s.ExercisesCreated, &s.AliasesCreated, &s.RoutinesCreated, &s.SkippedRows)
	return s, err
}

// cleanFileName returns the base name of name, trimmed and capped at 120
// characters ("import" when nothing is left). It is shown to the user and
// never logged.
func cleanFileName(name string) string {
	n := strings.TrimSpace(filepath.Base(strings.ReplaceAll(name, `\`, "/")))
	if n == "" || n == "." || n == "/" {
		n = "import"
	}
	if r := []rune(n); len(r) > 120 {
		n = string(r[:120])
	}
	return n
}

// CreateImport stores tbl, the rows read from a file called fileName, as an
// import in review. Nothing is written to the log. ctx cancels the work, db is
// the database and userID is the signed-in user. It returns the stored import
// with its rows parsed.
func CreateImport(ctx context.Context, db *sql.DB, userID int64, fileName string, tbl imports.Table) (ImportStored, error) {
	rows := imports.ParseRows(tbl.Rows)
	payload, err := json.Marshal(importPayload{Rows: rows, DateHint: tbl.DateHint, RoutineHint: tbl.RoutineHint, Pasted: tbl.Pasted})
	if err != nil {
		return ImportStored{}, err
	}
	res, err := db.ExecContext(ctx,
		`INSERT INTO imports (user_id, file_name, format, status, payload, has_dates) VALUES (?, ?, ?, 'review', ?, ?)`,
		userID, cleanFileName(fileName), tbl.Format, string(payload), tbl.HasDates)
	if err != nil {
		return ImportStored{}, err
	}
	id, _ := res.LastInsertId()
	return GetImport(ctx, db, userID, id)
}

// GetImport returns the user's import with this id and its rows, or
// ErrNotFound. ctx cancels the query, q is the database or a transaction, and
// userID is the owner.
func GetImport(ctx context.Context, q queryer, userID, id int64) (ImportStored, error) {
	var payload sql.NullString
	var hasDates bool
	row := q.QueryRowContext(ctx, `SELECT `+importCols+`, payload, has_dates FROM imports WHERE id = ? AND user_id = ?`, id, userID)
	var s ImportSummary
	err := row.Scan(&s.ID, &s.FileName, &s.Format, &s.Status, &s.CreatedAt, &s.Workouts, &s.Entries, &s.Sets,
		&s.ProblemRows, &s.ExercisesCreated, &s.AliasesCreated, &s.RoutinesCreated, &s.SkippedRows, &payload, &hasDates)
	if errors.Is(err, sql.ErrNoRows) {
		return ImportStored{}, ErrNotFound
	}
	if err != nil {
		return ImportStored{}, err
	}
	out := ImportStored{ImportSummary: s, HasDates: hasDates}
	if payload.Valid {
		var p importPayload
		if err := json.Unmarshal([]byte(payload.String), &p); err != nil {
			return ImportStored{}, fmt.Errorf("import payload: %w", err)
		}
		out.Rows, out.DateHint, out.RoutineHint = p.Rows, p.DateHint, p.RoutineHint
		out.Pasted = p.Pasted || (s.FileName == pastedFileName && s.Format == imports.FormatMarkdown)
	}
	return out, nil
}

// ListImports returns the user's newest 200 imports, newest first, without
// their rows. ctx cancels the work, db is the database and userID is the
// signed-in user.
func ListImports(ctx context.Context, db *sql.DB, userID int64) ([]ImportSummary, error) {
	rows, err := db.QueryContext(ctx, `SELECT `+importCols+` FROM imports WHERE user_id = ? ORDER BY id DESC LIMIT 200`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ImportSummary{}
	for rows.Next() {
		s, err := scanImportSummary(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// DeleteImport cancels a review or removes an undone import. A committed
// import must be undone first. ctx cancels the work, db is the database,
// userID is the signed-in user and id is the import. It returns ErrNotFound or
// 409 import_committed.
func DeleteImport(ctx context.Context, db *sql.DB, userID, id int64) error {
	rec, err := GetImport(ctx, db, userID, id)
	if err != nil {
		return err
	}
	if rec.Status == ImportImported {
		return conflict("import_committed", "This import is in your log. Undo it first.")
	}
	_, err = db.ExecContext(ctx, `DELETE FROM imports WHERE id = ? AND user_id = ?`, id, userID)
	return err
}

// ImportExercise is an exercise a name matched or may be, with what review
// needs to map a row to it.
type ImportExercise struct {
	ExerciseRef
	// Variation is the one the name picked (a display name or an alias with a
	// variation), or the only variation; nil when the name matched an
	// exercise with several.
	Variation  *Variation
	Variations []Variation
}

// target returns the variation rows go to unless the answer picks another: the
// one the name picked, else the first that isn't archived.
func (e ImportExercise) target() Variation {
	if e.Variation != nil {
		return *e.Variation
	}
	for _, v := range e.Variations {
		if !v.Archived {
			return v
		}
	}
	return e.Variations[0]
}

// pick returns the exercise as matched through ref, with the variation ref
// names (or the only one) picked.
func (e ImportExercise) pick(ref ExerciseRef) ImportExercise {
	e.ExerciseRef = ref
	e.Variation = nil
	for i, v := range e.Variations {
		if (ref.VariationID != nil && v.ID == *ref.VariationID) || (ref.VariationID == nil && len(e.Variations) == 1) {
			e.Variation = &e.Variations[i]
		}
	}
	return e
}

// ImportName is one distinct exercise name in a file and how it matched.
type ImportName struct {
	Name     string
	Kind     string
	Rows     int
	Exercise *ImportExercise
	Similar  []ImportExercise
	// Tracking and Load are what the rows imply (used for a new exercise).
	Tracking string
	Load     string
	Warnings []string
}

// nameKey returns s trimmed and in lowercase, the form names are looked up by.
func nameKey(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

// nameUse is what the rows say about one name.
type nameUse struct {
	name     string
	rows     int
	duration bool
	counted  bool // some row says reps or time
	bw       bool
	assisted bool
}

// namesInRows returns the distinct names of the readable rows that aren't
// skipped, in file order, with how each is used.
func namesInRows(rows []imports.Parsed) []*nameUse {
	idx := map[string]*nameUse{}
	var order []*nameUse
	for _, p := range rows {
		if p.Problem != "" || p.Skipped {
			continue
		}
		seen := map[string]bool{}
		for _, m := range p.Members {
			k := nameKey(m.Name)
			u := idx[k]
			if u == nil {
				u = &nameUse{name: m.Name}
				idx[k] = u
				order = append(order, u)
			}
			if !seen[k] {
				u.rows++
				seen[k] = true
			}
			u.duration = u.duration || m.Tracking == imports.TrackingDuration
			u.counted = u.counted || m.Tracking != ""
			u.bw = u.bw || m.Bodyweight
			u.assisted = u.assisted || m.Assisted
		}
	}
	return order
}

// tracking returns the tracking type the name's rows call for.
func (u *nameUse) tracking() string {
	if u.duration {
		return TrackingDuration
	}
	return TrackingWeightReps
}

// load returns the load type the name's rows call for; assistance wins over
// bodyweight.
func (u *nameUse) load() string {
	switch {
	case u.assisted:
		return LoadAssisted
	case u.bw:
		return LoadBodyweight
	}
	return LoadWeighted
}

// exerciseInfos returns the user's exercises with these ids and their
// variations, by exercise id. Use pick to set the variation a name chose. ctx
// cancels the query, q is the database or a transaction, and userID is the
// owner.
func exerciseInfos(ctx context.Context, q queryer, userID int64, ids []int64) (map[int64]ImportExercise, error) {
	out := map[int64]ImportExercise{}
	if len(ids) == 0 {
		return out, nil
	}
	args := []any{userID}
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := q.QueryContext(ctx,
		`SELECT e.id, e.name, e.archived FROM exercises e WHERE e.user_id = ? AND e.id IN (`+placeholders(len(ids))+`)`, args...)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var e ImportExercise
		if err := rows.Scan(&e.ID, &e.Name, &e.Archived); err != nil {
			rows.Close()
			return nil, err
		}
		e.Variations = []Variation{}
		out[e.ID] = e
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	vs, err := listVariations(ctx, q, userID, `AND va.exercise_id IN (`+placeholders(len(ids))+`)`, args[1:])
	if err != nil {
		return nil, err
	}
	for _, v := range vs {
		e := out[v.ExerciseID]
		e.Variations = append(e.Variations, v)
		out[v.ExerciseID] = e
	}
	return out, nil
}

// warningsFor compares u, how the rows use a name, with the variation of e
// they would go to. It returns the Warn* codes that apply.
func warningsFor(u *nameUse, e ImportExercise) []string {
	w := []string{}
	v := e.target()
	// Only bare "3xF" rows: they follow the variation, so nothing to flag.
	if u.counted && v.Tracking != u.tracking() {
		w = append(w, WarnTracking)
	}
	if u.assisted && v.Load != LoadAssisted {
		w = append(w, WarnAssist)
	}
	if u.bw && v.Load != LoadBodyweight {
		w = append(w, WarnBodyweight)
	}
	return w
}

// ImportNames matches every distinct name of the rows against the library as
// it is now. ctx cancels the query, q is the database or a transaction, and
// userID is the owner. It returns one ImportName per name, in file order.
func ImportNames(ctx context.Context, q queryer, userID int64, rows []imports.Parsed) ([]ImportName, error) {
	uses := namesInRows(rows)
	names := make([]string, len(uses))
	for i, u := range uses {
		names[i] = u.name
	}
	matches, err := MatchNames(ctx, q, userID, names)
	if err != nil {
		return nil, err
	}
	var ids []int64
	for _, m := range matches {
		if m.Exercise != nil {
			ids = append(ids, m.Exercise.ID)
		}
		for _, s := range m.Similar {
			ids = append(ids, s.ID)
		}
	}
	infos, err := exerciseInfos(ctx, q, userID, ids)
	if err != nil {
		return nil, err
	}
	out := make([]ImportName, len(uses))
	for i, u := range uses {
		m := matches[i]
		n := ImportName{Name: u.name, Kind: m.Kind, Rows: u.rows, Tracking: u.tracking(), Load: u.load(), Warnings: []string{}, Similar: []ImportExercise{}}
		if m.Exercise != nil {
			e := infos[m.Exercise.ID].pick(*m.Exercise)
			n.Exercise = &e
			n.Warnings = warningsFor(u, e)
		}
		for _, s := range m.Similar {
			n.Similar = append(n.Similar, infos[s.ID].pick(s))
		}
		if len(n.Similar) > 0 {
			n.Warnings = warningsFor(u, n.Similar[0])
		}
		out[i] = n
	}
	return out, nil
}

// ImportResolution is the answer for one name.
type ImportResolution struct {
	Name           string
	Action         string
	ExerciseID     *int64
	MuscleGroupIDs []int64
	VariationID    *int64
	VariationName  string
	// ExistingVariationName names the exercise's unnamed only variation when
	// VariationName adds a second (the rule of CreateVariation).
	ExistingVariationName string
}

// ImportCommit is what commit needs beyond the stored rows.
type ImportCommit struct {
	Date        string // required when the file has no dates
	Routine     string
	Resolutions []ImportResolution
	// SaveRoutine, when set, also saves one imported workout as a routine.
	SaveRoutine *SaveRoutine
}

// SaveRoutine asks for a routine built from an imported workout.
type SaveRoutine struct {
	Name    string
	GroupID *int64
	// FromDate and FromRoutine pick the workout (by its date and the label it
	// was imported under); empty means the first workout imported.
	FromDate    string
	FromRoutine string
}

// target is where a name's rows are logged.
type importTarget struct {
	exerciseID  int64
	variationID int64
	tracking    string
	load        string
}

// recordCreated remembers that the import importID created the row refID of
// this kind ("exercise", "variant", …), so undo can remove it. ctx cancels the
// work, tx is the caller's transaction and userID is the owner. It returns the
// write's error.
func recordCreated(ctx context.Context, tx *sql.Tx, importID, userID int64, kind string, refID int64) error {
	_, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO import_created (import_id, user_id, kind, ref_id) VALUES (?, ?, ?, ?)`,
		importID, userID, kind, refID)
	return err
}

// CommitImport writes the reviewed file to the log in one transaction, each
// workout tagged with the import so undo can remove it. It never changes an
// existing exercise, variant or target load. ctx cancels the work, db is the
// database, userID is the signed-in user and id is the import, and c holds the
// review's answers. It returns the import's counts, 409 import_not_in_review,
// or 409 import_decisions_pending listing the unanswered names.
func CommitImport(ctx context.Context, db *sql.DB, userID, id int64, c ImportCommit) (ImportSummary, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return ImportSummary{}, err
	}
	defer tx.Rollback()
	rec, err := GetImport(ctx, tx, userID, id)
	if err != nil {
		return ImportSummary{}, err
	}
	if rec.Status != ImportReview {
		return ImportSummary{}, conflict("import_not_in_review", "This import has already been imported.")
	}
	fileDate, fileRoutine := "", ""
	if !rec.HasDates {
		if err := validDate("date", c.Date); err != nil {
			return ImportSummary{}, err
		}
		fileDate = c.Date
		if r := strings.TrimSpace(c.Routine); r != "" {
			if len([]rune(r)) > 80 {
				return ImportSummary{}, invalid("routine", "is at most 80 characters")
			}
			fileRoutine = r
		}
	}
	var saveName string
	if c.SaveRoutine != nil {
		if saveName, err = cleanName("save_routine.name", c.SaveRoutine.Name); err != nil {
			return ImportSummary{}, err
		}
		if err := checkRoutineGroup(ctx, tx, userID, c.SaveRoutine.GroupID); err != nil {
			return ImportSummary{}, err
		}
		if c.SaveRoutine.FromDate != "" {
			if err := validDate("save_routine.from_date", c.SaveRoutine.FromDate); err != nil {
				return ImportSummary{}, err
			}
		}
	}
	names, err := ImportNames(ctx, tx, userID, rec.Rows)
	if err != nil {
		return ImportSummary{}, err
	}
	res := map[string]ImportResolution{}
	for _, r := range c.Resolutions {
		if r.Action != ResolveSame && r.Action != ResolveNew {
			return ImportSummary{}, invalid("resolutions", "action must be same or new")
		}
		res[nameKey(r.Name)] = r
	}
	var pending []ErrorDetail
	for _, n := range names {
		if _, ok := res[nameKey(n.Name)]; !ok && (n.Kind == MatchSimilar || n.Kind == MatchNew) {
			pending = append(pending, ErrorDetail{Field: "resolutions", Issue: n.Name})
		}
	}
	if len(pending) > 0 {
		return ImportSummary{}, &RuleError{Status: 409, Code: "import_decisions_pending",
			Message: "Answer every similar or new exercise name before importing.", Details: pending}
	}

	sum := ImportSummary{ID: id}
	targets := map[string]importTarget{}
	for _, n := range names {
		t, err := resolveName(ctx, tx, userID, id, n, res[nameKey(n.Name)], &sum)
		if err != nil {
			return ImportSummary{}, err
		}
		targets[nameKey(n.Name)] = t
	}

	w := &importWriter{ctx: ctx, tx: tx, userID: userID, importID: id, workouts: map[string]*importWorkout{}, supersets: map[string]supersetTarget{}}
	for _, p := range rec.Rows {
		if p.Skipped {
			continue
		}
		date, routine := p.Date, p.Routine
		if !rec.HasDates {
			date, routine = fileDate, fileRoutine
		}
		if p.Problem != "" {
			sum.ProblemRows++
			continue
		}
		if date == "" {
			sum.ProblemRows++
			continue
		}
		ok, err := w.writeRow(p, date, routine, targets)
		if err != nil {
			return ImportSummary{}, err
		}
		if !ok {
			sum.ProblemRows++
		}
	}
	sum.Workouts, sum.Entries, sum.Sets = w.workoutCount, w.entries, w.sets
	if c.SaveRoutine != nil {
		made, err := w.saveRoutine(saveName, *c.SaveRoutine)
		if err != nil {
			return ImportSummary{}, err
		}
		sum.RoutinesCreated = made
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE imports SET status = 'imported', workouts = ?, entries = ?, sets = ?, problem_rows = ?,
		        exercises_created = ?, aliases_created = ?, routines_created = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
		sum.Workouts, sum.Entries, sum.Sets, sum.ProblemRows, sum.ExercisesCreated, sum.AliasesCreated, sum.RoutinesCreated, nowTS(), id, userID); err != nil {
		return ImportSummary{}, err
	}
	// The review history holds cell contents and is of no further use.
	if _, err := tx.ExecContext(ctx, `DELETE FROM import_edits WHERE import_id = ? AND user_id = ?`, id, userID); err != nil {
		return ImportSummary{}, err
	}
	if err := tx.Commit(); err != nil {
		return ImportSummary{}, err
	}
	rec, err = GetImport(ctx, db, userID, id)
	return rec.ImportSummary, err
}

// resolveName decides which exercise and variation a name's rows go to,
// creating the exercise, alias and variation the answer asks for. ctx cancels
// the work, tx is the caller's transaction and userID is the owner. importID
// is the import, n the name, r its answer (empty for a plain match) and sum
// the counts to add to. It returns the target, or an error when the answer
// doesn't fit.
func resolveName(ctx context.Context, tx *sql.Tx, userID, importID int64, n ImportName, r ImportResolution, sum *ImportSummary) (importTarget, error) {
	var t importTarget
	matched := n.Kind == MatchExact || n.Kind == MatchAlias
	var picked *int64 // the variation the name matched
	switch {
	case matched && (r.Name == "" || (r.Action == ResolveSame && (r.ExerciseID == nil || *r.ExerciseID == n.Exercise.ID))):
		t.exerciseID = n.Exercise.ID
		if n.Exercise.Variation != nil {
			picked = &n.Exercise.Variation.ID
		}
	case r.Action == ResolveSame:
		if r.ExerciseID == nil {
			return t, invalid("resolutions", "same needs an exercise_id")
		}
		if ok, err := exists(ctx, tx, `SELECT 1 FROM exercises WHERE id = ? AND user_id = ?`, *r.ExerciseID, userID); err != nil {
			return t, err
		} else if !ok {
			return t, invalid("resolutions", "exercise_id is not one of your exercises")
		}
		t.exerciseID = *r.ExerciseID
	case r.Action == ResolveNew && !matched:
		if len(r.MuscleGroupIDs) == 0 {
			return t, invalid("resolutions", "new needs muscle_group_ids")
		}
		eid, err := createExerciseTx(ctx, tx, userID, NewExercise{
			Name: n.Name, GroupIDs: r.MuscleGroupIDs, Tracking: n.Tracking, Load: n.Load, FirstVariationName: r.VariationName,
		})
		if err != nil {
			return t, err
		}
		if err := recordCreated(ctx, tx, importID, userID, "exercise", eid); err != nil {
			return t, err
		}
		sum.ExercisesCreated++
		t.exerciseID = eid
		r.VariationName = "" // the first variation already has it
	default:
		return t, invalid("resolutions", "the answer for "+n.Name+" doesn't fit it")
	}
	vid, err := pickVariation(ctx, tx, userID, importID, t.exerciseID, picked, n, r)
	if err != nil {
		return t, err
	}
	if r.Action == ResolveSame && !(matched && t.exerciseID == n.Exercise.ID) {
		// The alias carries the variation only when the answer chose one.
		var aliasVar *int64
		if r.VariationID != nil || strings.TrimSpace(r.VariationName) != "" {
			aliasVar = &vid
		}
		created, err := addAliasTx(ctx, tx, userID, t.exerciseID, aliasVar, n.Name)
		if err != nil {
			return t, err
		}
		if created {
			var aid int64
			if err := tx.QueryRowContext(ctx, `SELECT id FROM exercise_aliases WHERE user_id = ? AND exercise_id = ? AND alias = ?`, userID, t.exerciseID, strings.TrimSpace(n.Name)).Scan(&aid); err != nil {
				return t, err
			}
			if err := recordCreated(ctx, tx, importID, userID, "alias", aid); err != nil {
				return t, err
			}
			sum.AliasesCreated++
		}
	}
	t.variationID = vid
	err = tx.QueryRowContext(ctx, `SELECT tracking, load FROM variations WHERE id = ?`, vid).Scan(&t.tracking, &t.load)
	return t, err
}

// pickVariation returns the variation a name's rows go to: the one the answer
// r asks for by id or name (created if new, naming an unnamed only variation
// as CreateVariation does), else picked, the one the name matched, else the
// exercise's first. ctx cancels the work, tx is the caller's transaction and
// userID is the owner. importID is the import, exerciseID the exercise and n
// the name, whose rows decide a new variation's tracking and load.
func pickVariation(ctx context.Context, tx *sql.Tx, userID, importID, exerciseID int64, picked *int64, n ImportName, r ImportResolution) (int64, error) {
	switch {
	case r.VariationID != nil:
		ok, err := exists(ctx, tx, `SELECT 1 FROM variations WHERE id = ? AND exercise_id = ? AND user_id = ?`, *r.VariationID, exerciseID, userID)
		if err != nil {
			return 0, err
		}
		if !ok {
			return 0, invalid("resolutions", "variation_id is not one of the exercise's variations")
		}
		return *r.VariationID, nil
	case strings.TrimSpace(r.VariationName) != "":
		name, err := cleanName("variation_name", r.VariationName)
		if err != nil {
			return 0, err
		}
		var id int64
		err = tx.QueryRowContext(ctx, `SELECT id FROM variations WHERE exercise_id = ? AND user_id = ? AND name = ?`, exerciseID, userID, name).Scan(&id)
		if err == nil {
			return id, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return 0, err
		}
		// A new variation is done the way the rows say.
		id, err = createVariationTx(ctx, tx, userID, exerciseID, NewVariation{Name: name, ExistingName: r.ExistingVariationName, Tracking: n.Tracking, Load: n.Load})
		if err != nil {
			return 0, err
		}
		return id, recordCreated(ctx, tx, importID, userID, "variation", id)
	case picked != nil:
		return *picked, nil
	}
	var id int64
	err := tx.QueryRowContext(ctx, `SELECT id FROM variations WHERE exercise_id = ? AND user_id = ? ORDER BY archived, sort_order, id LIMIT 1`,
		exerciseID, userID).Scan(&id)
	return id, err
}

type importWorkout struct {
	id       int64
	position int64
	date     string
	label    string      // the routine label it was imported under
	items    []ItemInput // its entries in order, for saving it as a routine
}

type supersetTarget struct {
	id      int64
	members []int64 // variant ids, in order
}

// importWriter writes rows as workouts, entries and sets.
type importWriter struct {
	ctx      context.Context
	tx       *sql.Tx
	userID   int64
	importID int64

	workouts     map[string]*importWorkout
	order        []*importWorkout // in the order they were created
	workoutCount int64
	entries      int64
	sets         int64
	supersets    map[string]supersetTarget
}

// memberPlan is a member's variant spec and the exercise it is logged on.
type memberPlan struct {
	m    imports.Member
	t    importTarget
	spec VariantSpec
	key  string
}

// planMember checks the member m against t, the exercise and variation it goes
// to, and returns the variant spec for the way it was done. A member the
// exercise can't hold makes the row a problem (the bool is false).
func planMember(m imports.Member, t importTarget) (memberPlan, bool) {
	p := memberPlan{m: m, t: t}
	if m.Tracking != "" && m.Tracking != t.tracking {
		return p, false
	}
	if m.BlankWeight && t.tracking == imports.TrackingWeightReps && t.load != LoadBodyweight {
		return p, false
	}
	if len(m.Sets) == 0 {
		return p, false
	}
	sc := domain.Scheme{Style: m.Style, Sets: int64(len(m.Sets))}
	first := m.Sets[0].Segments
	switch {
	case m.Style == imports.StyleDrop:
		for _, g := range first {
			st := domain.Step{Reps: g.Reps, Weight: g.Weight, ToFailure: g.ToFailure}
			if g.ToFailure {
				st.Reps = 0
			}
			sc.Steps = append(sc.Steps, st)
		}
	case t.tracking == imports.TrackingDuration:
		if sc.ToFailure = first[0].ToFailure; sc.ToFailure {
			break
		}
		var longest int64
		for _, s := range m.Sets {
			longest = max(longest, s.Segments[0].Seconds)
		}
		sc.TargetSeconds = &longest
	default:
		w := first[0].Weight
		for _, s := range m.Sets {
			g := s.Segments[0].Weight
			if t.load == LoadAssisted {
				w = min(w, g)
			} else {
				w = max(w, g)
			}
		}
		sc.TargetWeight = &w
		if sc.ToFailure = first[0].ToFailure; !sc.ToFailure {
			reps := first[0].Reps
			sc.Reps = &reps
		}
	}
	key, serr := domain.Validate(t.tracking, sc)
	if serr != nil {
		return p, false
	}
	p.spec, p.key = VariantSpec{VariationID: t.variationID, Scheme: sc}, key
	return p, true
}

// workoutFor returns the import's workout for this date and routine, creating
// it the first time. An empty routine means none; one the user has by that
// name is linked. The workout is stored as finished, at noon UTC.
func (w *importWriter) workoutFor(date, routine string) (*importWorkout, error) {
	k := date + "\x00" + routine
	if iw, ok := w.workouts[k]; ok {
		return iw, nil
	}
	var routineID any
	var routineName any
	if routine != "" {
		routineName = routine
		var id int64
		var name string
		err := w.tx.QueryRowContext(w.ctx, `SELECT id, name FROM routines WHERE user_id = ? AND lower(name) = lower(?) ORDER BY id LIMIT 1`, w.userID, routine).Scan(&id, &name)
		if err == nil {
			routineID, routineName = id, name
		} else if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
	}
	at := date + "T12:00:00.000Z"
	res, err := w.tx.ExecContext(w.ctx,
		`INSERT INTO workouts (user_id, routine_id, routine_name, date, started_at, finished_at, import_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		w.userID, routineID, routineName, date, at, at, w.importID)
	if err != nil {
		return nil, err
	}
	id, _ := res.LastInsertId()
	iw := &importWorkout{id: id, date: date, label: routine}
	w.workouts[k] = iw
	w.order = append(w.order, iw)
	w.workoutCount++
	return iw, nil
}

// writeRow logs the parsed row p as one entry of the workout for date and
// routine. targets maps each name to its exercise and variation. It returns
// false when the row can't be logged.
func (w *importWriter) writeRow(p imports.Parsed, date, routine string, targets map[string]importTarget) (bool, error) {
	plans := make([]memberPlan, len(p.Members))
	seen := map[string]bool{}
	for i, m := range p.Members {
		pl, ok := planMember(m, targets[nameKey(m.Name)])
		if !ok {
			return false, nil
		}
		sig := fmt.Sprintf("%d:%s:%s", pl.spec.VariationID, pl.spec.Style, pl.key)
		if seen[sig] {
			return false, nil // the same variant twice in one superset
		}
		seen[sig] = true
		plans[i] = pl
	}
	notes := append([]string{}, p.Notes...)
	for _, m := range p.Members {
		notes = append(notes, m.Notes...)
	}
	var entryNotes any
	if len(notes) > 0 {
		n := strings.Join(notes, "; ")
		if r := []rune(n); len(r) > 500 {
			n = string(r[:500])
		}
		entryNotes = n
	}

	var variantID, supersetID any
	var memberIDs []int64
	if len(plans) == 1 {
		id, existed, err := getOrCreateVariant(w.ctx, w.tx, w.userID, plans[0].spec, nil)
		if err != nil {
			return false, err
		}
		if !existed {
			if err := recordCreated(w.ctx, w.tx, w.importID, w.userID, "variant", id); err != nil {
				return false, err
			}
		}
		variantID, memberIDs = id, []int64{id}
	} else {
		st, err := w.supersetFor(plans)
		if err != nil {
			return false, err
		}
		supersetID, memberIDs = st.id, st.members
	}

	wk, err := w.workoutFor(date, routine)
	if err != nil {
		return false, err
	}
	wk.position++
	res, err := w.tx.ExecContext(w.ctx,
		`INSERT INTO workout_entries (workout_id, user_id, position, variant_id, superset_id, status, notes, target_decision)
		 VALUES (?, ?, ?, ?, ?, 'done', ?, 'keep')`,
		wk.id, w.userID, wk.position, variantID, supersetID, entryNotes)
	if err != nil {
		return false, err
	}
	entryID, _ := res.LastInsertId()
	w.entries++
	switch {
	case variantID != nil:
		v := variantID.(int64)
		wk.items = append(wk.items, ItemInput{VariantID: &v})
	case supersetID != nil:
		sid := supersetID.(int64)
		wk.items = append(wk.items, ItemInput{SupersetID: &sid})
	}
	for i, pl := range plans {
		for n, set := range pl.m.Sets {
			var round any
			if len(plans) > 1 {
				round = n + 1
			}
			sres, err := w.tx.ExecContext(w.ctx,
				`INSERT INTO logged_sets (user_id, entry_id, variant_id, set_number, round_number) VALUES (?, ?, ?, ?, ?)`,
				w.userID, entryID, memberIDs[i], n+1, round)
			if err != nil {
				return false, err
			}
			setID, _ := sres.LastInsertId()
			for pos, g := range set.Segments {
				var reps, secs any
				switch {
				case pl.t.tracking == imports.TrackingDuration:
					if !g.ToFailure || g.Seconds > 0 {
						secs = g.Seconds
					}
				case !g.ToFailure || g.Reps > 0:
					reps = g.Reps
				}
				if _, err := w.tx.ExecContext(w.ctx,
					`INSERT INTO set_segments (logged_set_id, position, weight, reps, seconds, to_failure) VALUES (?, ?, ?, ?, ?, ?)`,
					setID, pos+1, g.Weight, reps, secs, g.ToFailure); err != nil {
					return false, err
				}
			}
			w.sets++
		}
	}
	return true, nil
}

// saveRoutine saves one imported workout as a routine called name, or, when a
// routine of that name exists already, leaves it alone and only links the
// workouts to it. r says which workout and which group. It returns how many
// routines it created (0 or 1).
func (w *importWriter) saveRoutine(name string, r SaveRoutine) (int64, error) {
	if len(w.order) == 0 {
		return 0, invalid("save_routine", "needs at least one imported workout")
	}
	from := w.order[0]
	if r.FromDate != "" {
		from = nil
		for _, wk := range w.order {
			if wk.date == r.FromDate && (r.FromRoutine == "" || wk.label == r.FromRoutine) {
				from = wk
				break
			}
		}
		if from == nil {
			return 0, invalid("save_routine.from_date", "isn't one of the imported workouts")
		}
	}
	// Workouts imported under the same label belong to the same routine.
	link := func(routineID int64, routineName string) error {
		for _, wk := range w.order {
			if wk != from && (from.label == "" || wk.label != from.label) {
				continue
			}
			if _, err := w.tx.ExecContext(w.ctx, `UPDATE workouts SET routine_id = ?, routine_name = ? WHERE id = ? AND user_id = ?`,
				routineID, routineName, wk.id, w.userID); err != nil {
				return err
			}
		}
		return nil
	}
	var existing int64
	var existingName string
	err := w.tx.QueryRowContext(w.ctx, `SELECT id, name FROM routines WHERE user_id = ? AND lower(name) = lower(?) ORDER BY id LIMIT 1`, w.userID, name).Scan(&existing, &existingName)
	if err == nil {
		return 0, link(existing, existingName) // leave it alone
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	if len(from.items) == 0 {
		return 0, invalid("save_routine", "that workout has no exercises to save")
	}
	id, err := insertRoutine(w.ctx, w.tx, w.userID, name, r.GroupID, nil, from.items)
	if err != nil {
		return 0, err
	}
	if err := recordCreated(w.ctx, w.tx, w.importID, w.userID, "routine", id); err != nil {
		return 0, err
	}
	return 1, link(id, name)
}

// findSupersetID returns the user's superset whose members' variation, style
// and scheme (in order) read as sig, or sql.ErrNoRows. ctx cancels the query,
// tx is the database or a transaction, and userID is the owner.
func findSupersetID(ctx context.Context, tx queryer, userID int64, sig string) (int64, error) {
	var id int64
	err := tx.QueryRowContext(ctx,
		`SELECT s.id FROM supersets s
		  WHERE s.user_id = ?
		    AND (SELECT group_concat(k, '|') FROM (
		           SELECT v.variation_id || ':' || v.style || ':' || v.scheme_key AS k
		             FROM superset_members m JOIN variants v ON v.id = m.variant_id
		            WHERE m.superset_id = s.id ORDER BY m.position)) = ?
		  ORDER BY s.archived, s.id LIMIT 1`, userID, sig).Scan(&id)
	return id, err
}

// supersetFor returns the superset with exactly the members in plans (same
// variation, style and scheme, in order), creating it if there is none.
func (w *importWriter) supersetFor(plans []memberPlan) (supersetTarget, error) {
	keys := make([]string, len(plans))
	for i, pl := range plans {
		keys[i] = fmt.Sprintf("%d:%s:%s", pl.spec.VariationID, pl.spec.Style, pl.key)
	}
	sig := strings.Join(keys, "|")
	if st, ok := w.supersets[sig]; ok {
		return st, nil
	}
	id, err := findSupersetID(w.ctx, w.tx, w.userID, sig)
	created := false
	if errors.Is(err, sql.ErrNoRows) {
		res, err := w.tx.ExecContext(w.ctx, `INSERT INTO supersets (user_id) VALUES (?)`, w.userID)
		if err != nil {
			return supersetTarget{}, err
		}
		id, _ = res.LastInsertId()
		members := make([]MemberInput, len(plans))
		for i := range plans {
			spec := plans[i].spec
			members[i] = MemberInput{Spec: &spec}
		}
		if err := writeMembers(w.ctx, w.tx, w.userID, id, members); err != nil {
			return supersetTarget{}, err
		}
		created = true
	} else if err != nil {
		return supersetTarget{}, err
	}
	rows, err := w.tx.QueryContext(w.ctx, `SELECT variant_id FROM superset_members WHERE superset_id = ? ORDER BY position`, id)
	if err != nil {
		return supersetTarget{}, err
	}
	st := supersetTarget{id: id}
	for rows.Next() {
		var v int64
		if err := rows.Scan(&v); err != nil {
			rows.Close()
			return supersetTarget{}, err
		}
		st.members = append(st.members, v)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return supersetTarget{}, err
	}
	if created {
		if err := recordCreated(w.ctx, w.tx, w.importID, w.userID, "superset", id); err != nil {
			return supersetTarget{}, err
		}
	}
	w.supersets[sig] = st
	return st, nil
}

// UndoPreview is what undoing an import would remove: the counts of what it
// logged, and the names of the plan rows it created that nothing else uses
// (those go only when the undo isn't asked to keep exercises).
type UndoPreview struct {
	Workouts, Entries, Sets                                       int64
	Routines, Exercises, Variations, Supersets, Variants, Aliases []string
}

// undoStep deletes one kind of created row, but only when nothing else uses
// it. name selects its display name under the same condition, so the preview
// lists exactly what the delete then removes.
type undoStep struct {
	kind, table, name, cond string
}

var undoSteps = []undoStep{
	// A routine the import saved goes first: it would keep its exercises in use.
	{"routine", "routines", `routines.name`, `1 = 1`},
	// Supersets first (their variants go with them), then loose variants, then
	// variations, aliases and exercises.
	{"superset", "supersets",
		`coalesce(supersets.name, (SELECT group_concat(e.name, ' + ') FROM superset_members m
		   JOIN variants v ON v.id = m.variant_id JOIN exercises e ON e.id = v.exercise_id WHERE m.superset_id = supersets.id))`,
		`NOT EXISTS (SELECT 1 FROM workout_entries e WHERE e.superset_id = supersets.id)
		 AND NOT EXISTS (SELECT 1 FROM routine_items i WHERE i.superset_id = supersets.id)`},
	{"variant", "variants",
		`(SELECT ` + displayNameSQL("e", "va") + ` FROM variations va JOIN exercises e ON e.id = va.exercise_id
		   WHERE va.id = variants.variation_id) || ' · ' || variants.scheme_key`,
		`NOT EXISTS (SELECT 1 FROM logged_sets s WHERE s.variant_id = variants.id)
		 AND NOT EXISTS (SELECT 1 FROM workout_entries e WHERE e.variant_id = variants.id OR e.swapped_from_variant_id = variants.id)
		 AND NOT EXISTS (SELECT 1 FROM routine_items i WHERE i.variant_id = variants.id)`},
	{"variation", "variations",
		`(SELECT ` + displayNameSQL("e", "variations") + ` FROM exercises e WHERE e.id = variations.exercise_id)`,
		`NOT EXISTS (SELECT 1 FROM variants v WHERE v.variation_id = variations.id)`},
	{"alias", "exercise_aliases", `exercise_aliases.alias`, `1 = 1`},
	{"exercise", "exercises", `exercises.name`, `NOT EXISTS (SELECT 1 FROM variants v WHERE v.exercise_id = exercises.id)`},
}

// undoTx deletes an import's workouts and, unless keep, the plan rows it
// created that nothing else uses, and returns what it removed. It marks
// nothing; the caller commits (undo) or rolls back (preview). ctx cancels the
// work, tx is the caller's transaction and userID is the owner. rec is the
// import.
func undoTx(ctx context.Context, tx *sql.Tx, userID int64, rec ImportStored, keep bool) (UndoPreview, error) {
	pv := UndoPreview{Workouts: rec.Workouts, Entries: rec.Entries, Sets: rec.Sets}
	if _, err := tx.ExecContext(ctx, `DELETE FROM workouts WHERE import_id = ? AND user_id = ?`, rec.ID, userID); err != nil {
		return pv, err
	}
	{
		created := map[string][]int64{}
		rows, err := tx.QueryContext(ctx, `SELECT kind, ref_id FROM import_created WHERE import_id = ? AND user_id = ? ORDER BY ref_id`, rec.ID, userID)
		if err != nil {
			return pv, err
		}
		for rows.Next() {
			var kind string
			var ref int64
			if err := rows.Scan(&kind, &ref); err != nil {
				rows.Close()
				return pv, err
			}
			created[kind] = append(created[kind], ref)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return pv, err
		}
		for _, st := range undoSteps {
			if keep && st.kind != "routine" {
				continue // a routine always goes; the rest stays as library items
			}
			ids := created[st.kind]
			sort.Slice(ids, func(a, b int) bool { return ids[a] > ids[b] })
			for _, ref := range ids {
				var name sql.NullString
				err := tx.QueryRowContext(ctx,
					`SELECT `+st.name+` FROM `+st.table+` WHERE id = ? AND user_id = ? AND `+st.cond, ref, userID).Scan(&name)
				if errors.Is(err, sql.ErrNoRows) {
					continue // used by something else, or already gone with its superset
				}
				if err != nil {
					return pv, err
				}
				if _, err := tx.ExecContext(ctx, `DELETE FROM `+st.table+` WHERE id = ? AND user_id = ? AND `+st.cond, ref, userID); err != nil {
					return pv, err
				}
				switch st.kind {
				case "routine":
					pv.Routines = append(pv.Routines, name.String)
				case "superset":
					pv.Supersets = append(pv.Supersets, name.String)
				case "variant":
					pv.Variants = append(pv.Variants, name.String)
				case "variation":
					pv.Variations = append(pv.Variations, name.String)
				case "alias":
					pv.Aliases = append(pv.Aliases, name.String)
				case "exercise":
					pv.Exercises = append(pv.Exercises, name.String)
				}
			}
		}
	}
	// What was kept belongs to the library now: nothing ties it to the import.
	_, err := tx.ExecContext(ctx, `DELETE FROM import_created WHERE import_id = ? AND user_id = ?`, rec.ID, userID)
	return pv, err
}

// importedForUndo returns the user's import with this id if it can be undone;
// otherwise ErrNotFound or 409 import_not_undoable. ctx cancels the work, tx
// is the caller's transaction and userID is the owner.
func importedForUndo(ctx context.Context, tx *sql.Tx, userID, id int64) (ImportStored, error) {
	rec, err := GetImport(ctx, tx, userID, id)
	if err != nil {
		return rec, err
	}
	if rec.Status != ImportImported {
		return rec, conflict("import_not_undoable", "Only an imported file can be undone.")
	}
	return rec, nil
}

// PreviewUndo lists what undoing an import (removing the exercises it created)
// would delete. It runs the real undo and rolls it back, so the list is
// exactly what the undo removes. It writes nothing. ctx cancels the work, db
// is the database, userID is the signed-in user and id is the import. It
// returns ErrNotFound or 409 import_not_undoable.
func PreviewUndo(ctx context.Context, db *sql.DB, userID, id int64) (UndoPreview, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return UndoPreview{}, err
	}
	defer tx.Rollback()
	rec, err := importedForUndo(ctx, tx, userID, id)
	if err != nil {
		return UndoPreview{}, err
	}
	return undoTx(ctx, tx, userID, rec, false)
}

// UndoImport removes an import in one transaction: its workouts always, and,
// unless keepExercises, the supersets, variants, variations, aliases and
// exercises it created that nothing else uses. With keepExercises those stay
// as ordinary library items. ctx cancels the work, db is the database, userID
// is the signed-in user and id is the import. It returns the import, now
// undone, or ErrNotFound or 409 import_not_undoable.
func UndoImport(ctx context.Context, db *sql.DB, userID, id int64, keepExercises bool) (ImportSummary, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return ImportSummary{}, err
	}
	defer tx.Rollback()
	rec, err := importedForUndo(ctx, tx, userID, id)
	if err != nil {
		return ImportSummary{}, err
	}
	if _, err := undoTx(ctx, tx, userID, rec, keepExercises); err != nil {
		return ImportSummary{}, err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE imports SET status = 'undone', workouts = 0, entries = 0, sets = 0, exercises_created = 0, aliases_created = 0, routines_created = 0, updated_at = ?
		  WHERE id = ? AND user_id = ?`, nowTS(), id, userID); err != nil {
		return ImportSummary{}, err
	}
	if err := tx.Commit(); err != nil {
		return ImportSummary{}, err
	}
	rec, err = GetImport(ctx, db, userID, id)
	return rec.ImportSummary, err
}
