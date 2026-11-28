-- =============================================================================
-- Migration 0002: the plan side of the model (root AGENTS.md §5;
-- backend/AGENTS.md "Plan vs log"): muscle groups, exercises, variations,
-- variants, supersets, routine groups and routines.
-- =============================================================================
-- Weights are INTEGER hundredths of a pound and durations INTEGER seconds;
-- there is no REAL column anywhere. Every user-owned table carries user_id,
-- and composite foreign keys (x_id, user_id) stop a row from pointing at
-- another user's row.

CREATE TABLE muscle_groups (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    -- Hidden from pickers; kept on exercises, history and analytics.
    deprecated INTEGER NOT NULL DEFAULT 0 CHECK (deprecated IN (0, 1)),
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (user_id, name),
    UNIQUE (id, user_id)
) STRICT;

CREATE TABLE exercises (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
    tracking   TEXT    NOT NULL DEFAULT 'weight_reps' CHECK (tracking IN ('weight_reps', 'duration')),
    load       TEXT    NOT NULL DEFAULT 'weighted' CHECK (load IN ('weighted', 'bodyweight', 'assisted')),
    -- How-to notes (form cues).
    notes      TEXT,
    archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (user_id, name),
    UNIQUE (id, user_id)
) STRICT;

-- One primary group per exercise (partial unique index below) plus any
-- secondary groups. Only the primary counts toward volume and streaks.
CREATE TABLE exercise_muscle_groups (
    exercise_id     INTEGER NOT NULL,
    muscle_group_id INTEGER NOT NULL,
    user_id         INTEGER NOT NULL,
    is_primary      INTEGER NOT NULL CHECK (is_primary IN (0, 1)),
    PRIMARY KEY (exercise_id, muscle_group_id),
    FOREIGN KEY (exercise_id, user_id) REFERENCES exercises (id, user_id) ON DELETE CASCADE,
    -- A group in use can't be deleted (409 muscle_group_in_use), only deprecated.
    FOREIGN KEY (muscle_group_id, user_id) REFERENCES muscle_groups (id, user_id)
) STRICT;

CREATE UNIQUE INDEX exercise_muscle_groups_one_primary ON exercise_muscle_groups (exercise_id) WHERE is_primary = 1;
CREATE INDEX exercise_muscle_groups_group_idx ON exercise_muscle_groups (muscle_group_id);

-- Created by import ("Same exercise"), so later imports match the name.
CREATE TABLE exercise_aliases (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL,
    exercise_id INTEGER NOT NULL,
    alias       TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(alias)) > 0),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (user_id, alias),
    FOREIGN KEY (exercise_id, user_id) REFERENCES exercises (id, user_id) ON DELETE CASCADE
) STRICT;

-- A named way of doing an exercise ("Standard", "Incline bench").
CREATE TABLE variations (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL,
    exercise_id INTEGER NOT NULL,
    name        TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
    sort_order  INTEGER NOT NULL DEFAULT 0,
    archived    INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (exercise_id, name),
    UNIQUE (id, user_id),
    UNIQUE (id, exercise_id),
    FOREIGN KEY (exercise_id, user_id) REFERENCES exercises (id, user_id) ON DELETE CASCADE
) STRICT;

CREATE TABLE supersets (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT,
    archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (id, user_id)
) STRICT;

-- The plan for one way of doing an exercise: one row per exercise, variation,
-- context (isolated, or a superset), style and scheme. The scheme and the
-- variation never change; only the target load does.
--   straight weight_reps: sets × reps, target_weight
--   straight duration:    sets, target_seconds
--   drop (weight_reps):   sets, steps in variant_steps (each with its weight)
-- scheme_key is the canonical text of the scheme ("3x14", "3", "1x10>8>6"),
-- so uniqueness is one partial index per context.
CREATE TABLE variants (
    id             INTEGER PRIMARY KEY,
    user_id        INTEGER NOT NULL,
    exercise_id    INTEGER NOT NULL,
    variation_id   INTEGER NOT NULL,
    superset_id    INTEGER,
    style          TEXT    NOT NULL CHECK (style IN ('straight', 'drop')),
    sets           INTEGER NOT NULL CHECK (sets BETWEEN 1 AND 99),
    reps           INTEGER CHECK (reps BETWEEN 1 AND 999),
    scheme_key     TEXT    NOT NULL CHECK (length(scheme_key) > 0),
    target_weight  INTEGER CHECK (target_weight >= 0),
    target_seconds INTEGER CHECK (target_seconds >= 1),
    archived       INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (id, user_id),
    UNIQUE (id, superset_id),
    FOREIGN KEY (exercise_id, user_id) REFERENCES exercises (id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (variation_id, exercise_id) REFERENCES variations (id, exercise_id) ON DELETE CASCADE,
    FOREIGN KEY (superset_id, user_id) REFERENCES supersets (id, user_id) ON DELETE CASCADE
) STRICT;

CREATE UNIQUE INDEX variants_isolated_scheme ON variants (variation_id, style, scheme_key) WHERE superset_id IS NULL;
CREATE UNIQUE INDEX variants_superset_scheme ON variants (superset_id, variation_id, style, scheme_key) WHERE superset_id IS NOT NULL;
CREATE INDEX variants_exercise_idx ON variants (exercise_id);

-- The steps of a drop variant, each with its own reps and target weight.
-- There is no direction rule; at least two steps is enforced by the store.
CREATE TABLE variant_steps (
    variant_id    INTEGER NOT NULL REFERENCES variants (id) ON DELETE CASCADE,
    position      INTEGER NOT NULL CHECK (position >= 1),
    reps          INTEGER NOT NULL CHECK (reps BETWEEN 1 AND 999),
    target_weight INTEGER NOT NULL CHECK (target_weight >= 0),
    PRIMARY KEY (variant_id, position)
) STRICT;

-- A superset's ordered members. Each member is a variant whose context is
-- this superset (the composite key (variant_id, superset_id) enforces it).
CREATE TABLE superset_members (
    superset_id INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    position    INTEGER NOT NULL CHECK (position >= 1),
    variant_id  INTEGER NOT NULL,
    PRIMARY KEY (superset_id, position),
    UNIQUE (superset_id, variant_id),
    FOREIGN KEY (superset_id, user_id) REFERENCES supersets (id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (variant_id, superset_id) REFERENCES variants (id, superset_id) ON DELETE CASCADE
) STRICT;

-- A folder of routines, usually one per split day.
CREATE TABLE routine_groups (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (user_id, name),
    UNIQUE (id, user_id)
) STRICT;

-- updated_at changes only when the items change (added, removed, reordered).
-- group_id is a plain key so deleting a group can SET NULL; the trigger below
-- keeps it within the same user.
CREATE TABLE routines (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    group_id   INTEGER REFERENCES routine_groups (id) ON DELETE SET NULL,
    name       TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    notes      TEXT,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (id, user_id)
) STRICT;

CREATE INDEX routines_user_group_idx ON routines (user_id, group_id, sort_order);

CREATE TRIGGER routines_group_same_user_insert BEFORE INSERT ON routines
WHEN NEW.group_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM routine_groups g WHERE g.id = NEW.group_id AND g.user_id = NEW.user_id)
BEGIN
    SELECT RAISE(ABORT, 'routine group belongs to another user');
END;

CREATE TRIGGER routines_group_same_user_update BEFORE UPDATE OF group_id, user_id ON routines
WHEN NEW.group_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM routine_groups g WHERE g.id = NEW.group_id AND g.user_id = NEW.user_id)
BEGIN
    SELECT RAISE(ABORT, 'routine group belongs to another user');
END;

-- Exactly one of an isolated variant or a superset. Items hold no numbers.
CREATE TABLE routine_items (
    id          INTEGER PRIMARY KEY,
    routine_id  INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    position    INTEGER NOT NULL CHECK (position >= 1),
    variant_id  INTEGER,
    superset_id INTEGER,
    CHECK ((variant_id IS NULL) <> (superset_id IS NULL)),
    UNIQUE (routine_id, position),
    FOREIGN KEY (routine_id, user_id) REFERENCES routines (id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (variant_id, user_id) REFERENCES variants (id, user_id),
    FOREIGN KEY (superset_id, user_id) REFERENCES supersets (id, user_id)
) STRICT;

CREATE INDEX routine_items_variant_idx ON routine_items (variant_id);
CREATE INDEX routine_items_superset_idx ON routine_items (superset_id);

-- A routine item's variant must be isolated (superset variants are reached
-- through their superset).
CREATE TRIGGER routine_items_isolated_variant BEFORE INSERT ON routine_items
WHEN NEW.variant_id IS NOT NULL
 AND EXISTS (SELECT 1 FROM variants v WHERE v.id = NEW.variant_id AND v.superset_id IS NOT NULL)
BEGIN
    SELECT RAISE(ABORT, 'routine item variant must be isolated');
END;
