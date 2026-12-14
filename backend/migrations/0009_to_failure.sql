-- migrate: rebuild
-- =============================================================================
-- Migration 0009: sets to failure (root AGENTS.md §5): a count may be
-- "until no more reps are possible" instead of a number.
-- =============================================================================
-- variants.to_failure: a straight scheme with no reps (weight × reps) and no
-- target seconds (duration). variant_steps and set_segments are rebuilt so a
-- failure row may leave its count NULL; every other row keeps the old rules.

ALTER TABLE variants ADD COLUMN to_failure INTEGER NOT NULL DEFAULT 0 CHECK (to_failure IN (0, 1));

CREATE TABLE variant_steps_new (
    variant_id    INTEGER NOT NULL REFERENCES variants (id) ON DELETE CASCADE,
    position      INTEGER NOT NULL CHECK (position >= 1),
    reps          INTEGER CHECK (reps BETWEEN 1 AND 999),
    target_weight INTEGER NOT NULL CHECK (target_weight >= 0),
    to_failure    INTEGER NOT NULL DEFAULT 0 CHECK (to_failure IN (0, 1)),
    CHECK ((reps IS NULL) = (to_failure = 1)),
    PRIMARY KEY (variant_id, position)
) STRICT;
INSERT INTO variant_steps_new (variant_id, position, reps, target_weight)
SELECT variant_id, position, reps, target_weight FROM variant_steps;
DROP TABLE variant_steps;
ALTER TABLE variant_steps_new RENAME TO variant_steps;

-- A segment has reps or seconds; one to failure may have neither (the count
-- wasn't recorded), never both.
CREATE TABLE set_segments_new (
    logged_set_id INTEGER NOT NULL REFERENCES logged_sets (id) ON DELETE CASCADE,
    position      INTEGER NOT NULL CHECK (position >= 1),
    weight        INTEGER NOT NULL DEFAULT 0 CHECK (weight >= 0),
    reps          INTEGER CHECK (reps BETWEEN 0 AND 999),
    seconds       INTEGER CHECK (seconds BETWEEN 1 AND 86400),
    to_failure    INTEGER NOT NULL DEFAULT 0 CHECK (to_failure IN (0, 1)),
    CHECK (reps IS NULL OR seconds IS NULL),
    CHECK (to_failure = 1 OR reps IS NOT NULL OR seconds IS NOT NULL),
    PRIMARY KEY (logged_set_id, position)
) STRICT;
INSERT INTO set_segments_new (logged_set_id, position, weight, reps, seconds)
SELECT logged_set_id, position, weight, reps, seconds FROM set_segments;
DROP TABLE set_segments;
ALTER TABLE set_segments_new RENAME TO set_segments;
