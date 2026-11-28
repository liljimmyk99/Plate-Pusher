-- =============================================================================
-- Migration 0003: the log side of the model (root AGENTS.md §5): workouts,
-- their entries, logged sets and set segments, plus the imports table that
-- workouts point at (filled in by M4).
-- =============================================================================
-- Logged sets are history: no plan change (target load, variation, exercise,
-- muscle group, superset, routine) ever writes to logged_sets or
-- set_segments. Weights are INTEGER hundredths of a pound, durations INTEGER
-- seconds, never negative.

-- An import batch (M4). Workouts it created point at it so undo can delete them.
CREATE TABLE imports (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    file_name  TEXT    NOT NULL,
    format     TEXT    NOT NULL CHECK (format IN ('markdown', 'xlsx', 'csv')),
    status     TEXT    NOT NULL DEFAULT 'review',
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (id, user_id)
) STRICT;

-- A logged session. routine_name is the routine's name at the time, so a
-- renamed or deleted routine never changes history. routine_id is a plain
-- key so deleting a routine can SET NULL; triggers keep it within the user.
-- date is the user's local calendar date, sent by the client.
CREATE TABLE workouts (
    id           INTEGER PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    routine_id   INTEGER REFERENCES routines (id) ON DELETE SET NULL,
    routine_name TEXT,
    date         TEXT    NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
    started_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    finished_at  TEXT,
    notes        TEXT,
    import_id    INTEGER,
    UNIQUE (id, user_id),
    FOREIGN KEY (import_id, user_id) REFERENCES imports (id, user_id) ON DELETE CASCADE
) STRICT;

-- At most one workout in progress per user.
CREATE UNIQUE INDEX workouts_one_in_progress ON workouts (user_id) WHERE finished_at IS NULL;
CREATE INDEX workouts_user_date_idx ON workouts (user_id, date, id);
CREATE INDEX workouts_routine_idx ON workouts (routine_id);

CREATE TRIGGER workouts_routine_same_user_insert BEFORE INSERT ON workouts
WHEN NEW.routine_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM routines r WHERE r.id = NEW.routine_id AND r.user_id = NEW.user_id)
BEGIN
    SELECT RAISE(ABORT, 'routine belongs to another user');
END;

CREATE TRIGGER workouts_routine_same_user_update BEFORE UPDATE OF routine_id, user_id ON workouts
WHEN NEW.routine_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM routines r WHERE r.id = NEW.routine_id AND r.user_id = NEW.user_id)
BEGIN
    SELECT RAISE(ABORT, 'routine belongs to another user');
END;

-- One planned or ad-hoc item of a workout: exactly one of an isolated variant
-- or a superset. status is 'pending' while the workout is in progress, then
-- 'done' or 'skipped'. swapped_from_variant_id is the planned variant when the
-- entry was swapped for another. target_decision records the answer to its
-- target prompt ('update' or 'keep'), or NULL while unanswered.
CREATE TABLE workout_entries (
    id                      INTEGER PRIMARY KEY,
    workout_id              INTEGER NOT NULL,
    user_id                 INTEGER NOT NULL,
    position                INTEGER NOT NULL CHECK (position >= 1),
    variant_id              INTEGER,
    superset_id             INTEGER,
    status                  TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'skipped')),
    swapped_from_variant_id INTEGER,
    ad_hoc                  INTEGER NOT NULL DEFAULT 0 CHECK (ad_hoc IN (0, 1)),
    notes                   TEXT,
    target_decision         TEXT CHECK (target_decision IN ('update', 'keep')),
    CHECK ((variant_id IS NULL) <> (superset_id IS NULL)),
    CHECK (swapped_from_variant_id IS NULL OR variant_id IS NOT NULL),
    UNIQUE (id, user_id),
    UNIQUE (workout_id, position),
    FOREIGN KEY (workout_id, user_id) REFERENCES workouts (id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (variant_id, user_id) REFERENCES variants (id, user_id),
    FOREIGN KEY (superset_id, user_id) REFERENCES supersets (id, user_id),
    FOREIGN KEY (swapped_from_variant_id, user_id) REFERENCES variants (id, user_id)
) STRICT;

CREATE INDEX workout_entries_variant_idx ON workout_entries (variant_id);
CREATE INDEX workout_entries_superset_idx ON workout_entries (superset_id);
CREATE INDEX workout_entries_swapped_idx ON workout_entries (swapped_from_variant_id);

-- An entry's variant must be isolated (superset variants are logged through
-- their superset's entry).
CREATE TRIGGER workout_entries_isolated_variant_insert BEFORE INSERT ON workout_entries
WHEN NEW.variant_id IS NOT NULL
 AND EXISTS (SELECT 1 FROM variants v WHERE v.id = NEW.variant_id AND v.superset_id IS NOT NULL)
BEGIN
    SELECT RAISE(ABORT, 'workout entry variant must be isolated');
END;

CREATE TRIGGER workout_entries_isolated_variant_update BEFORE UPDATE OF variant_id ON workout_entries
WHEN NEW.variant_id IS NOT NULL
 AND EXISTS (SELECT 1 FROM variants v WHERE v.id = NEW.variant_id AND v.superset_id IS NOT NULL)
BEGIN
    SELECT RAISE(ABORT, 'workout entry variant must be isolated');
END;

-- One set as it was done. variant_id is the variant it was done as (the
-- entry's variant, or a superset member's variant), even when the number of
-- sets or reps differs from the scheme. round_number is set for superset
-- entries (one set per member per round). client_id makes retries
-- idempotent: the same client_id on an entry returns the existing set.
CREATE TABLE logged_sets (
    id           INTEGER PRIMARY KEY,
    user_id      INTEGER NOT NULL,
    entry_id     INTEGER NOT NULL,
    variant_id   INTEGER NOT NULL,
    set_number   INTEGER NOT NULL CHECK (set_number >= 1),
    round_number INTEGER CHECK (round_number >= 1),
    client_id    TEXT CHECK (client_id IS NULL OR length(client_id) BETWEEN 1 AND 64),
    created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (id, user_id),
    UNIQUE (entry_id, variant_id, set_number),
    UNIQUE (entry_id, client_id),
    FOREIGN KEY (entry_id, user_id) REFERENCES workout_entries (id, user_id) ON DELETE CASCADE,
    -- No cascade: a variant with logged sets can't be deleted, only archived.
    FOREIGN KEY (variant_id, user_id) REFERENCES variants (id, user_id)
) STRICT;

CREATE INDEX logged_sets_variant_idx ON logged_sets (variant_id);

-- The parts of a logged set. A normal set has one segment; a drop set has
-- one per step, in whatever order the weights went. Exactly one of reps
-- (weight × reps exercises) or seconds (duration exercises).
CREATE TABLE set_segments (
    logged_set_id INTEGER NOT NULL REFERENCES logged_sets (id) ON DELETE CASCADE,
    position      INTEGER NOT NULL CHECK (position >= 1),
    weight        INTEGER NOT NULL DEFAULT 0 CHECK (weight >= 0),
    reps          INTEGER CHECK (reps BETWEEN 0 AND 999),
    seconds       INTEGER CHECK (seconds BETWEEN 1 AND 86400),
    CHECK ((reps IS NULL) <> (seconds IS NULL)),
    PRIMARY KEY (logged_set_id, position)
) STRICT;

-- Safety nets behind the store's checks (backend/AGENTS.md "Archive, don't
-- delete"): a variant used by any workout can't be deleted, and an
-- exercise's load can't change once it has logged sets.
CREATE TRIGGER variants_no_delete_with_history BEFORE DELETE ON variants
WHEN EXISTS (SELECT 1 FROM logged_sets s WHERE s.variant_id = OLD.id)
  OR EXISTS (SELECT 1 FROM workout_entries e WHERE e.variant_id = OLD.id OR e.swapped_from_variant_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'variant has history');
END;

CREATE TRIGGER supersets_no_delete_with_history BEFORE DELETE ON supersets
WHEN EXISTS (SELECT 1 FROM workout_entries e WHERE e.superset_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'superset has history');
END;

CREATE TRIGGER exercises_load_locked BEFORE UPDATE OF load, tracking ON exercises
WHEN (NEW.load <> OLD.load OR NEW.tracking <> OLD.tracking)
 AND EXISTS (SELECT 1 FROM logged_sets s JOIN variants v ON v.id = s.variant_id WHERE v.exercise_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'exercise has logged sets');
END;
