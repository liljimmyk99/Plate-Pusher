-- migrate: rebuild
-- =============================================================================
-- Migration 0012: exercises are group titles (M7; root AGENTS.md §5 and §10
-- "Exercises are group titles" and "Muscle groups").
-- =============================================================================
-- Tracking, load and how-to notes move from exercises to their variations. A
-- variation's name may be NULL while it is its exercise's only variation. The
-- primary flag goes from both muscle-group tables: an exercise has equal
-- groups, and a variation's rows are extras on top of its exercise's.
-- logged_sets and set_segments are never touched.
--
-- variations and both muscle-group tables are rebuilt; the runner turns
-- foreign keys off for this recipe, so variants, aliases and the rest keep
-- pointing at the same ids. No trigger or view referenced these tables before
-- 0012, so only their table constraints and plain indexes are recreated
-- (the one_primary indexes go with is_primary).

CREATE TABLE variations_new (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL,
    exercise_id INTEGER NOT NULL,
    -- NULL only while it is the exercise's only variation (triggers below).
    name        TEXT    COLLATE NOCASE CHECK (name IS NULL OR length(trim(name)) > 0),
    sort_order  INTEGER NOT NULL DEFAULT 0,
    tracking    TEXT    NOT NULL DEFAULT 'weight_reps' CHECK (tracking IN ('weight_reps', 'duration')),
    load        TEXT    NOT NULL DEFAULT 'weighted' CHECK (load IN ('weighted', 'bodyweight', 'assisted')),
    -- How-to notes (form cues).
    notes       TEXT,
    archived    INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (exercise_id, name),
    UNIQUE (id, user_id),
    UNIQUE (id, exercise_id),
    FOREIGN KEY (exercise_id, user_id) REFERENCES exercises (id, user_id) ON DELETE CASCADE
) STRICT;

-- An exercise's only variation named "Standard" loses its name; any other
-- keeps it. The exercise's notes come first, then the variation's own.
INSERT INTO variations_new (id, user_id, exercise_id, name, sort_order, tracking, load, notes, archived, created_at)
SELECT v.id, v.user_id, v.exercise_id,
       CASE WHEN v.name = 'Standard' AND (SELECT count(*) FROM variations o WHERE o.exercise_id = v.exercise_id) = 1
            THEN NULL ELSE v.name END,
       v.sort_order, e.tracking, e.load,
       CASE WHEN e.notes IS NULL THEN v.notes
            WHEN v.notes IS NULL OR v.notes = e.notes THEN e.notes
            ELSE e.notes || char(10) || char(10) || v.notes END,
       v.archived, v.created_at
  FROM variations v JOIN exercises e ON e.id = v.exercise_id;
DROP TABLE variations;
ALTER TABLE variations_new RENAME TO variations;

-- A NULL name is refused when the exercise has two or more variations, and
-- so is a second variation while the first is unnamed (the store names both
-- in one transaction first).
CREATE TRIGGER variations_name_required_insert BEFORE INSERT ON variations
WHEN EXISTS (SELECT 1 FROM variations o WHERE o.exercise_id = NEW.exercise_id
              AND (NEW.name IS NULL OR o.name IS NULL))
BEGIN
    SELECT RAISE(ABORT, 'variation name required');
END;

CREATE TRIGGER variations_name_required_update BEFORE UPDATE OF name, exercise_id ON variations
WHEN EXISTS (SELECT 1 FROM variations o WHERE o.exercise_id = NEW.exercise_id AND o.id <> NEW.id
              AND (NEW.name IS NULL OR o.name IS NULL))
BEGIN
    SELECT RAISE(ABORT, 'variation name required');
END;

-- Replaces exercises_load_locked (dropped with the exercise columns below).
CREATE TRIGGER variations_load_locked BEFORE UPDATE OF load, tracking ON variations
WHEN (NEW.load <> OLD.load OR NEW.tracking <> OLD.tracking)
 AND EXISTS (SELECT 1 FROM logged_sets s JOIN variants v ON v.id = s.variant_id WHERE v.variation_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'variation has logged sets');
END;

-- The exercise's columns now live on its variations.
DROP TRIGGER exercises_load_locked;
ALTER TABLE exercises DROP COLUMN tracking;
ALTER TABLE exercises DROP COLUMN load;
ALTER TABLE exercises DROP COLUMN notes;

-- Muscle groups are equal: both tables are rebuilt without is_primary. Rows
-- are copied former primary first, so the first row of each owner is the one
-- the store reported as primary until #225 removes that. A variation's own
-- groups that its exercise already has are duplicates and are dropped; the
-- rest stay as extras.
CREATE TABLE exercise_muscle_groups_new (
    exercise_id     INTEGER NOT NULL,
    muscle_group_id INTEGER NOT NULL,
    user_id         INTEGER NOT NULL,
    PRIMARY KEY (exercise_id, muscle_group_id),
    FOREIGN KEY (exercise_id, user_id) REFERENCES exercises (id, user_id) ON DELETE CASCADE,
    -- A group in use can't be deleted (409 muscle_group_in_use), only deprecated.
    FOREIGN KEY (muscle_group_id, user_id) REFERENCES muscle_groups (id, user_id)
) STRICT;
INSERT INTO exercise_muscle_groups_new (exercise_id, muscle_group_id, user_id)
SELECT exercise_id, muscle_group_id, user_id FROM exercise_muscle_groups ORDER BY exercise_id, is_primary DESC, rowid;
DROP TABLE exercise_muscle_groups;
ALTER TABLE exercise_muscle_groups_new RENAME TO exercise_muscle_groups;
CREATE INDEX exercise_muscle_groups_group_idx ON exercise_muscle_groups (muscle_group_id);

CREATE TABLE variation_muscle_groups_new (
    variation_id    INTEGER NOT NULL,
    muscle_group_id INTEGER NOT NULL,
    user_id         INTEGER NOT NULL,
    PRIMARY KEY (variation_id, muscle_group_id),
    FOREIGN KEY (variation_id, user_id) REFERENCES variations (id, user_id) ON DELETE CASCADE,
    -- A group in use can't be deleted (409 muscle_group_in_use), only deprecated.
    FOREIGN KEY (muscle_group_id, user_id) REFERENCES muscle_groups (id, user_id)
) STRICT;
INSERT INTO variation_muscle_groups_new (variation_id, muscle_group_id, user_id)
SELECT vm.variation_id, vm.muscle_group_id, vm.user_id
  FROM variation_muscle_groups vm JOIN variations v ON v.id = vm.variation_id
 WHERE NOT EXISTS (SELECT 1 FROM exercise_muscle_groups em
                    WHERE em.exercise_id = v.exercise_id AND em.muscle_group_id = vm.muscle_group_id)
 ORDER BY vm.variation_id, vm.is_primary DESC, vm.rowid;
DROP TABLE variation_muscle_groups;
ALTER TABLE variation_muscle_groups_new RENAME TO variation_muscle_groups;
CREATE INDEX variation_muscle_groups_group_idx ON variation_muscle_groups (muscle_group_id);

-- A variation's effective groups: its exercise's plus its own extras. Used for
-- pickers, filters, muscle-group volume and streaks.
CREATE VIEW variation_effective_muscle_groups AS
SELECT v.id AS variation_id, v.user_id, em.muscle_group_id
  FROM variations v JOIN exercise_muscle_groups em ON em.exercise_id = v.exercise_id
UNION
SELECT vm.variation_id, vm.user_id, vm.muscle_group_id FROM variation_muscle_groups vm;

-- "Same exercise" in import review can also name the variation it matched.
-- The store keeps it within the alias's exercise.
ALTER TABLE exercise_aliases ADD COLUMN variation_id INTEGER REFERENCES variations (id) ON DELETE SET NULL;
