-- =============================================================================
-- Migration 0008: a variation can have its own notes and muscle groups
-- (M4, use cases 2, 16 and 19; root AGENTS.md §5).
-- =============================================================================
-- A variation with no rows in variation_muscle_groups inherits the
-- exercise's groups. When it has rows, exactly one is primary, and that
-- primary is what counts for volume and streaks of sets done as it.

ALTER TABLE variations ADD COLUMN notes TEXT;

CREATE TABLE variation_muscle_groups (
    variation_id    INTEGER NOT NULL,
    muscle_group_id INTEGER NOT NULL,
    user_id         INTEGER NOT NULL,
    is_primary      INTEGER NOT NULL CHECK (is_primary IN (0, 1)),
    PRIMARY KEY (variation_id, muscle_group_id),
    FOREIGN KEY (variation_id, user_id) REFERENCES variations (id, user_id) ON DELETE CASCADE,
    -- A group in use can't be deleted (409 muscle_group_in_use), only deprecated.
    FOREIGN KEY (muscle_group_id, user_id) REFERENCES muscle_groups (id, user_id)
) STRICT;

CREATE UNIQUE INDEX variation_muscle_groups_one_primary ON variation_muscle_groups (variation_id) WHERE is_primary = 1;
CREATE INDEX variation_muscle_groups_group_idx ON variation_muscle_groups (muscle_group_id);
