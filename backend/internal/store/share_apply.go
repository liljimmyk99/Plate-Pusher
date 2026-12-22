package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/liljimmyk99/plate-pusher/backend/internal/domain"
)

// shareVarPos is where a file variant sits.
type shareVarPos struct {
	ei, vi   int
	variant  ShareVariant
	tracking string
	load     string
}

type shareExercise struct {
	id        int64
	created   bool
	variation []int64 // per file variation
}

type shareImporter struct {
	ctx      context.Context
	tx       *sql.Tx
	uid      int64
	importID int64
	in       ShareImportInput
	f        *ShareFile

	groups   map[string]*GroupRef
	keep     map[int64]bool
	answers  map[string]ShareGroupAnswer
	targets  map[string]ShareTargetAnswer
	derived  map[string]ShareTargetAnswer
	pos      map[string]shareVarPos
	pending  []ErrorDetail
	sum      ImportSummary
	varIDs   map[string]int64
	superIDs map[string]int64
}

// ImportShare copies a share file into the caller's library in one transaction
// and records it as an import with format 'share', so undo works like for any
// import. It never writes a workout: a workout share only becomes a routine
// (save_as_routine), with each new variant's target taken from the logged
// working weight. ctx cancels the work, db is the database, uid is the caller,
// and in holds the file and the review's answers. It returns what was created,
// 400 invalid_share, or a 409 *_pending error listing the questions still to
// answer.
func ImportShare(ctx context.Context, db *sql.DB, uid int64, in ShareImportInput) (ShareImportResult, error) {
	f := &in.Share
	if err := ValidateShare(f); err != nil {
		return ShareImportResult{}, err
	}
	if f.Kind == ShareWorkoutKind && !in.SaveAsRoutine {
		return ShareImportResult{}, invalid("save_as_routine", "is required to import a workout share")
	}
	if err := skipShareVariations(&in); err != nil {
		return ShareImportResult{}, err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return ShareImportResult{}, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO imports (user_id, file_name, format, status) VALUES (?, ?, 'share', 'imported')`, uid, shareFileName(f))
	if err != nil {
		return ShareImportResult{}, err
	}
	id, _ := res.LastInsertId()
	s := &shareImporter{ctx: ctx, tx: tx, uid: uid, importID: id, in: in, f: f, keep: map[int64]bool{},
		answers: map[string]ShareGroupAnswer{}, targets: map[string]ShareTargetAnswer{}, pos: map[string]shareVarPos{},
		varIDs: map[string]int64{}, superIDs: map[string]int64{}}
	out, err := s.run()
	if err != nil {
		return ShareImportResult{}, err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE imports SET exercises_created = ?, aliases_created = ?, routines_created = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
		s.sum.ExercisesCreated, s.sum.AliasesCreated, s.sum.RoutinesCreated, nowTS(), id, uid); err != nil {
		return ShareImportResult{}, err
	}
	if err := tx.Commit(); err != nil {
		return ShareImportResult{}, err
	}
	out.ImportID = id
	return out, nil
}

// skipShareVariations drops the skipped variations from the file before the
// import reads it, and any exercise left with none, so nothing later asks
// about them. Answers aimed at dropped variants are dropped with them. in is
// the import, changed in place. It returns a validation error when a skipped
// variation isn't in the file or nothing would be left.
func skipShareVariations(in *ShareImportInput) error {
	if len(in.SkipVariations) == 0 {
		return nil
	}
	f := &in.Share
	if f.Kind != ShareExerciseKind && f.Kind != ShareLibraryKind {
		return invalid("skip_variations", "is only for exercise and library shares")
	}
	key := func(ex string, vn *string) [2]string { return [2]string{lc(ex), lc(deref(vn))} }
	skip := map[[2]string]bool{}
	for _, r := range in.SkipVariations {
		skip[key(r.Exercise, r.Variation)] = true
	}
	found := map[[2]string]bool{}
	dropped := map[string]bool{}
	var exs []ShareExercise
	for _, e := range f.Exercises {
		var vs []ShareVariation
		for _, va := range e.Variations {
			k := key(e.Name, va.Name)
			if skip[k] {
				found[k] = true
				for _, v := range va.Variants {
					dropped[v.Ref] = true
				}
				continue
			}
			vs = append(vs, va)
		}
		if len(vs) > 0 {
			e.Variations = vs
			exs = append(exs, e)
		}
	}
	for _, r := range in.SkipVariations {
		if !found[key(r.Exercise, r.Variation)] {
			return invalid("skip_variations", r.Exercise+" has no such variation in the file")
		}
	}
	if len(exs) == 0 {
		return invalid("skip_variations", "leaves nothing to import")
	}
	f.Exercises = exs
	var ts []ShareTargetAnswer
	for _, t := range in.Targets {
		if !dropped[t.Ref] {
			ts = append(ts, t)
		}
	}
	in.Targets = ts
	return nil
}

// run applies the whole file: it reads the answers, refuses if any question is
// still open, then writes the exercises, variants, supersets and routine. It
// returns what was created, or the first error.
func (s *shareImporter) run() (ShareImportResult, error) {
	var out ShareImportResult
	f := s.f
	for ei, e := range f.Exercises {
		for vi, va := range e.Variations {
			for _, v := range va.Variants {
				s.pos[v.Ref] = shareVarPos{ei: ei, vi: vi, variant: v, tracking: va.Tracking, load: va.Load}
			}
		}
	}
	if err := s.readAnswers(); err != nil {
		return out, err
	}
	s.derived = shareDerived(f, s.pos)

	names, err := matchShareNames(s.ctx, s.tx, s.uid, f)
	if err != nil {
		return out, err
	}
	res := map[string]ImportResolution{}
	for _, r := range s.in.Resolutions {
		if r.Action != ResolveSame && r.Action != ResolveNew {
			return out, invalid("resolutions", "action must be same or new")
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
		return out, &RuleError{Status: 409, Code: "import_decisions_pending",
			Message: "Answer every similar or new exercise name before importing.", Details: pending}
	}
	if s.groups, err = loadGroupsByName(s.ctx, s.tx, s.uid); err != nil {
		return out, err
	}
	for _, n := range shareGroupNames(f) {
		a := s.answers[lc(n)]
		if s.groups[lc(n)] == nil && a.MuscleGroupID == nil && !a.Create {
			pending = append(pending, ErrorDetail{Field: "groups", Issue: n})
		}
	}
	if len(pending) > 0 {
		return out, &RuleError{Status: 409, Code: "share_groups_pending",
			Message: "Choose or create a muscle group for every group in the file.", Details: pending}
	}

	exs := make([]shareExercise, len(f.Exercises))
	for i := range f.Exercises {
		if exs[i], err = s.exercise(f.Exercises[i], names[i], res[nameKey(names[i].Name)]); err != nil {
			return out, err
		}
	}

	inSuperset := map[string]bool{}
	for _, ss := range f.Supersets {
		for _, m := range ss.Members {
			inSuperset[m] = true
		}
	}
	for ei, e := range f.Exercises {
		for vi, va := range e.Variations {
			for ji, v := range va.Variants {
				if inSuperset[v.Ref] {
					continue
				}
				p := fmt.Sprintf("exercises[%d].variations[%d].variants[%d]", ei, vi, ji)
				id, _, err := s.variant(p, s.pos[v.Ref], exs[ei].variation[vi])
				if err != nil {
					return out, err
				}
				s.varIDs[v.Ref] = id
			}
		}
	}
	for si, ss := range f.Supersets {
		if err := s.superset(fmt.Sprintf("supersets[%d]", si), ss, exs); err != nil {
			return out, err
		}
	}
	if len(s.pending) > 0 {
		return out, &RuleError{Status: 409, Code: "share_targets_pending",
			Message: "Enter a target load for every new variant.", Details: s.pending}
	}

	switch f.Kind {
	case ShareExerciseKind:
		out.ExerciseID = &exs[0].id
	case ShareLibraryKind:
	default:
		rid, err := s.routine()
		if err != nil {
			return out, err
		}
		out.RoutineID = &rid
	}
	return out, nil
}

// readAnswers checks the review's group and target answers and indexes them by
// group name and variant ref. It returns a validation error for one that
// doesn't fit the file.
func (s *shareImporter) readAnswers() error {
	for _, a := range s.in.Groups {
		s.answers[lc(a.Name)] = a
	}
	for _, t := range s.in.Targets {
		p, ok := s.pos[t.Ref]
		if !ok {
			return invalid("targets", "ref "+t.Ref+" isn't a variant in the file")
		}
		if t.Weight != nil {
			if e := domain.CheckWeight("targets", *t.Weight); e != nil {
				return invalid("targets", e.Issue)
			}
		}
		for _, w := range t.StepWeights {
			if e := domain.CheckWeight("targets", w); e != nil {
				return invalid("targets", e.Issue)
			}
		}
		if t.Seconds != nil {
			if e := domain.CheckSeconds("targets", *t.Seconds); e != nil {
				return invalid("targets", e.Issue)
			}
		}
		if t.StepWeights != nil && len(t.StepWeights) != len(p.variant.Steps) {
			return invalid("targets", "step_weights must have one weight per step of "+t.Ref)
		}
		s.targets[t.Ref] = t
	}
	return nil
}

// shareDerived returns each variant's target read from the workout share f, by
// ref: the logged working weight (§5 target prompts), the longest duration, or
// the first full drop's step weights. pos describes the variant behind each
// ref. It is empty for other kinds and for a file without weights.
func shareDerived(f *ShareFile, pos map[string]shareVarPos) map[string]ShareTargetAnswer {
	out := map[string]ShareTargetAnswer{}
	if f.Workout == nil || !f.IncludesWeights {
		return out
	}
	sets := map[string][][]domain.Seg{}
	for _, e := range f.Workout.Entries {
		for _, st := range e.Sets {
			segs := make([]domain.Seg, len(st.Segments))
			for i, g := range st.Segments {
				segs[i] = domain.Seg{Reps: g.Reps, Seconds: g.Seconds, ToFailure: g.ToFailure}
				if g.Weight != nil {
					segs[i].Weight = *g.Weight
				}
			}
			sets[st.Variant] = append(sets[st.Variant], segs)
		}
	}
	for ref, ss := range sets {
		p := pos[ref]
		var a ShareTargetAnswer
		switch {
		case p.variant.Style == domain.StyleDrop:
			for _, set := range ss {
				if len(set) == len(p.variant.Steps) {
					for _, g := range set {
						a.StepWeights = append(a.StepWeights, g.Weight)
					}
					break
				}
			}
		case p.tracking == TrackingDuration:
			if d, ok := domain.LongestDuration(ss); ok && !p.variant.ToFailure {
				a.Seconds = &d
			}
		default:
			if w, ok := domain.WorkingWeight(p.load, ss); ok {
				a.Weight = &w
			}
		}
		out[ref] = a
	}
	return out
}

// gid returns the id of the caller's muscle group for a name in the file:
// their own of that name, the one they picked, or one created now.
func (s *shareImporter) gid(name string) (int64, error) {
	k := lc(name)
	if g := s.groups[k]; g != nil {
		if g.Deprecated {
			s.keep[g.ID] = true
		}
		return g.ID, nil
	}
	a := s.answers[k]
	if a.MuscleGroupID != nil {
		var g GroupRef
		err := s.tx.QueryRowContext(s.ctx, `SELECT id, name, deprecated FROM muscle_groups WHERE id = ? AND user_id = ?`, *a.MuscleGroupID, s.uid).
			Scan(&g.ID, &g.Name, &g.Deprecated)
		if errors.Is(err, sql.ErrNoRows) {
			return 0, invalid("groups", "muscle_group_id isn't one of your muscle groups")
		}
		if err != nil {
			return 0, err
		}
		if g.Deprecated {
			s.keep[g.ID] = true
		}
		return g.ID, nil
	}
	n, err := cleanName("groups", name)
	if err != nil {
		return 0, err
	}
	res, err := s.tx.ExecContext(s.ctx,
		`INSERT INTO muscle_groups (user_id, name, sort_order)
		 VALUES (?, ?, (SELECT coalesce(max(sort_order), 0) + 1 FROM muscle_groups WHERE user_id = ?))`, s.uid, n, s.uid)
	if err != nil {
		return 0, err
	}
	id, _ := res.LastInsertId()
	s.groups[k] = &GroupRef{ID: id, Name: n}
	return id, nil
}

// gids returns the ids of the caller's muscle groups for names, as gid finds
// them.
func (s *shareImporter) gids(names []string) ([]int64, error) {
	out := []int64{}
	for _, n := range names {
		id, err := s.gid(n)
		if err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, nil
}

// variationExtras gives the variation id the extra groups of va, its variation
// in the file. A deprecated group the caller already has is kept, as for an
// exercise's groups. It returns the first error.
func (s *shareImporter) variationExtras(id int64, va ShareVariation) error {
	ids, err := s.gids(va.ExtraGroups)
	if err != nil || len(ids) == 0 {
		return err
	}
	if err := checkGroups(s.ctx, s.tx, s.uid, "extra_groups", ids, s.keep); err != nil {
		return err
	}
	return writeExtras(s.ctx, s.tx, s.uid, id, ids)
}

// newVariation adds va, a variation in the file, to the exercise exerciseID
// and returns its id. Naming the caller's unnamed only variation follows
// CreateVariation: existing names it. record remembers it for undo.
func (s *shareImporter) newVariation(exerciseID int64, va ShareVariation, existing string, record bool) (int64, error) {
	if va.Name == nil {
		return 0, errVariationNameRequired
	}
	id, err := createVariationTx(s.ctx, s.tx, s.uid, exerciseID, NewVariation{Name: *va.Name, ExistingName: existing,
		Tracking: va.Tracking, Load: va.Load, Notes: va.Notes})
	if err != nil {
		return 0, err
	}
	if record {
		if err := recordCreated(s.ctx, s.tx, s.importID, s.uid, "variation", id); err != nil {
			return 0, err
		}
	}
	return id, s.variationExtras(id, va)
}

// exercise settles e, one exercise of the file: the caller's own (matched or
// answered "same"), or a new one; then each of its variations. n is how its
// name matched and r the caller's answer. It returns the exercise's id and its
// variations' ids, or an error when the answer doesn't fit.
func (s *shareImporter) exercise(e ShareExercise, n ImportName, r ImportResolution) (shareExercise, error) {
	var x shareExercise
	matched := n.Kind == MatchExact || n.Kind == MatchAlias
	var existing *ImportExercise
	switch {
	case matched && (r.Name == "" || (r.Action == ResolveSame && (r.ExerciseID == nil || *r.ExerciseID == n.Exercise.ID))):
		existing = n.Exercise
	case r.Action == ResolveSame:
		if r.ExerciseID == nil {
			return x, invalid("resolutions", "same needs an exercise_id")
		}
		infos, err := exerciseInfos(s.ctx, s.tx, s.uid, []int64{*r.ExerciseID})
		if err != nil {
			return x, err
		}
		got, ok := infos[*r.ExerciseID]
		if !ok {
			return x, invalid("resolutions", "exercise_id is not one of your exercises")
		}
		got = got.pick(got.ExerciseRef)
		created, err := addAliasTx(s.ctx, s.tx, s.uid, got.ID, nil, n.Name)
		if err != nil {
			return x, err
		}
		if created {
			var aid int64
			if err := s.tx.QueryRowContext(s.ctx, `SELECT id FROM exercise_aliases WHERE user_id = ? AND exercise_id = ? AND alias = ?`, s.uid, got.ID, strings.TrimSpace(n.Name)).Scan(&aid); err != nil {
				return x, err
			}
			if err := recordCreated(s.ctx, s.tx, s.importID, s.uid, "alias", aid); err != nil {
				return x, err
			}
			s.sum.AliasesCreated++
		}
		existing = &got
	case r.Action == ResolveNew && !matched:
	default:
		return x, invalid("resolutions", "the answer for "+n.Name+" doesn't fit it")
	}

	x.variation = make([]int64, len(e.Variations))
	if existing == nil {
		groups, err := s.gids(e.MuscleGroups)
		if err != nil {
			return x, err
		}
		first := e.Variations[0]
		x.id, err = createExerciseTx(s.ctx, s.tx, s.uid, NewExercise{Name: e.Name, GroupIDs: groups,
			Tracking: first.Tracking, Load: first.Load, Notes: first.Notes, FirstVariationName: deref(first.Name), KeepGroups: s.keep})
		if err != nil {
			return x, err
		}
		x.created = true
		if err := recordCreated(s.ctx, s.tx, s.importID, s.uid, "exercise", x.id); err != nil {
			return x, err
		}
		s.sum.ExercisesCreated++
		if err := s.tx.QueryRowContext(s.ctx, `SELECT id FROM variations WHERE exercise_id = ? AND user_id = ? ORDER BY id LIMIT 1`, x.id, s.uid).Scan(&x.variation[0]); err != nil {
			return x, err
		}
		if err := s.variationExtras(x.variation[0], first); err != nil {
			return x, err
		}
		for i := 1; i < len(e.Variations); i++ {
			if x.variation[i], err = s.newVariation(x.id, e.Variations[i], "", false); err != nil {
				return x, err
			}
		}
		return x, nil
	}

	x.id = existing.ID
	byID := map[int64]Variation{}
	for _, v := range existing.Variations {
		byID[v.ID] = v
	}
	for i, va := range e.Variations {
		var mapped int64
		for _, m := range s.in.VariationMap {
			if lc(m.Exercise) == lc(e.Name) && ((m.Variation == nil && va.Name == nil) || (m.Variation != nil && va.Name != nil && lc(*m.Variation) == lc(*va.Name))) {
				mapped = m.VariationID
			}
		}
		var to Variation
		switch {
		case mapped != 0:
			v, ok := byID[mapped]
			if !ok {
				return x, invalid("variation_map", "variation_id isn't a variation of "+existing.Name)
			}
			to = v
		default:
			v, ok := shareVariationFor(existing, va)
			if !ok {
				id, err := s.newVariation(x.id, va, r.ExistingVariationName, true)
				if err != nil {
					return x, err
				}
				x.variation[i] = id
				continue
			}
			to = v
		}
		if to.Tracking != va.Tracking {
			return x, invalid("resolutions", n.Name+" is done a different way (weight × reps or timed) than your variation")
		}
		x.variation[i] = to.ID
	}
	return x, nil
}

// fill returns the variant at p with its target load: the caller's answer,
// else what the workout logged, else the file's. missing is true when a weight
// is still absent.
func (s *shareImporter) fill(p shareVarPos) (v ShareVariant, missing bool) {
	v = p.variant
	v.Steps = append([]ShareStep(nil), p.variant.Steps...)
	ans, dv := s.targets[v.Ref], s.derived[v.Ref]
	pick := func(a, d, file *int64) *int64 {
		switch {
		case a != nil:
			return a
		case d != nil:
			return d
		}
		return file
	}
	switch {
	case v.Style == domain.StyleDrop:
		for i := range v.Steps {
			var a, d *int64
			if ans.StepWeights != nil {
				a = &ans.StepWeights[i]
			}
			if dv.StepWeights != nil {
				d = &dv.StepWeights[i]
			}
			if v.Steps[i].TargetWeight = pick(a, d, v.Steps[i].TargetWeight); v.Steps[i].TargetWeight == nil {
				missing = true
			}
		}
	case p.tracking == TrackingWeightReps:
		if v.TargetWeight = pick(ans.Weight, dv.Weight, v.TargetWeight); v.TargetWeight == nil {
			missing = true
		}
	case !v.ToFailure:
		v.TargetSeconds = pick(ans.Seconds, dv.Seconds, v.TargetSeconds)
	}
	return v, missing
}

// plan returns the scheme and key of the variant at p, and whether a weight is
// still missing. That weight is stood in for by 0 (the variant must then
// already exist). path is the variant's place in the file, for errors.
func (s *shareImporter) plan(path string, p shareVarPos) (domain.Scheme, string, bool, error) {
	v, missing := s.fill(p)
	zero := int64(0)
	if v.TargetWeight == nil && p.tracking == TrackingWeightReps && v.Style == domain.StyleStraight {
		v.TargetWeight = &zero
	}
	for i := range v.Steps {
		if v.Steps[i].TargetWeight == nil {
			v.Steps[i].TargetWeight = &zero
		}
	}
	sc, key, err := shareScheme(path, p.tracking, v, true)
	return sc, key, missing, err
}

// variant gets or creates the isolated variant at p on the variation
// variationID. An existing variant keeps the caller's own target. path is its
// place in the file, for errors. It returns the variant's id and whether it
// existed; one that still needs a weight is added to s.pending with id 0.
func (s *shareImporter) variant(path string, p shareVarPos, variationID int64) (int64, bool, error) {
	sc, key, missing, err := s.plan(path, p)
	if err != nil {
		return 0, false, err
	}
	if missing {
		var id int64
		err := s.tx.QueryRowContext(s.ctx, `SELECT id FROM variants WHERE variation_id = ? AND style = ? AND scheme_key = ? AND superset_id IS NULL`,
			variationID, sc.Style, key).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			s.pending = append(s.pending, ErrorDetail{Field: "targets", Issue: p.variant.Ref})
			return 0, false, nil
		}
		return id, true, err
	}
	id, existed, err := getOrCreateVariant(s.ctx, s.tx, s.uid, VariantSpec{VariationID: variationID, Scheme: sc}, nil)
	if err != nil {
		return 0, false, err
	}
	if !existed {
		if err := recordCreated(s.ctx, s.tx, s.importID, s.uid, "variant", id); err != nil {
			return 0, false, err
		}
	}
	return id, existed, nil
}

// superset finds the caller's superset with the same members as ss, or creates
// it with the file's variants (their targets, or the logged working weights).
// path is its place in the file, for errors, and exs holds the settled
// exercises. When it is new and a weight is missing, its members are added to
// s.pending instead. It returns the first error.
func (s *shareImporter) superset(path string, ss ShareSuperset, exs []shareExercise) error {
	plans := make([]memberPlan, len(ss.Members))
	anyMissing := false
	for i, ref := range ss.Members {
		p := s.pos[ref]
		sc, key, missing, err := s.plan(path+fmt.Sprintf(".members[%d]", i), p)
		if err != nil {
			return err
		}
		anyMissing = anyMissing || missing
		plans[i] = memberPlan{spec: VariantSpec{VariationID: exs[p.ei].variation[p.vi], Scheme: sc}, key: key}
	}
	keys := make([]string, len(plans))
	for i, pl := range plans {
		keys[i] = fmt.Sprintf("%d:%s:%s", pl.spec.VariationID, pl.spec.Style, pl.key)
	}
	sig := ""
	for i, k := range keys {
		if i > 0 {
			sig += "|"
		}
		sig += k
	}
	_, err := findSupersetID(s.ctx, s.tx, s.uid, sig)
	isNew := errors.Is(err, sql.ErrNoRows)
	if err != nil && !isNew {
		return err
	}
	if isNew && anyMissing {
		for _, ref := range ss.Members {
			s.pending = append(s.pending, ErrorDetail{Field: "targets", Issue: ref})
		}
		return nil
	}
	w := &importWriter{ctx: s.ctx, tx: s.tx, userID: s.uid, importID: s.importID, supersets: map[string]supersetTarget{}}
	st, err := w.supersetFor(plans)
	if err != nil {
		return err
	}
	if isNew && ss.Name != nil {
		name, err := cleanSupersetName(ss.Name)
		if err != nil {
			return err
		}
		if _, err := s.tx.ExecContext(s.ctx, `UPDATE supersets SET name = ? WHERE id = ? AND user_id = ?`, name, st.id, s.uid); err != nil {
			return err
		}
	}
	s.superIDs[ss.Ref] = st.id
	for i, ref := range ss.Members {
		s.varIDs[ref] = st.members[i]
	}
	return nil
}

// routine saves the file's routine, or a workout share's entries as one, and
// returns its id.
func (s *shareImporter) routine() (int64, error) {
	var refs []string
	var notes *string
	if s.f.Routine != nil {
		refs, notes = s.f.Routine.Items, s.f.Routine.Notes
	} else {
		for _, e := range s.f.Workout.Entries {
			if e.Variant != nil {
				refs = append(refs, *e.Variant)
			} else {
				refs = append(refs, *e.Superset)
			}
		}
	}
	items := make([]ItemInput, len(refs))
	for i, r := range refs {
		if id, ok := s.superIDs[r]; ok {
			items[i] = ItemInput{SupersetID: &id}
			continue
		}
		id := s.varIDs[r]
		items[i] = ItemInput{VariantID: &id}
	}
	name := s.in.RoutineName
	if name == "" {
		var err error
		if name, _, err = shareRoutineName(s.ctx, s.tx, s.uid, s.f); err != nil {
			return 0, err
		}
	}
	name, err := cleanName("routine_name", name)
	if err != nil {
		return 0, err
	}
	if err := checkRoutineGroup(s.ctx, s.tx, s.uid, s.in.RoutineGroupID); err != nil {
		return 0, err
	}
	if notes, err = cleanRoutineNotes(notes); err != nil {
		return 0, err
	}
	id, err := insertRoutine(s.ctx, s.tx, s.uid, name, s.in.RoutineGroupID, notes, items)
	if err != nil {
		return 0, err
	}
	s.sum.RoutinesCreated = 1
	return id, recordCreated(s.ctx, s.tx, s.importID, s.uid, "routine", id)
}
