-- =============================================================================
-- Migration 0004: target-load history (M3, use case 16). A variant's target
-- load is overwritten in place; this table keeps every value it has had, so
-- the progression chart can draw the target as a step line. Rows are written
-- when a variant is created and whenever its target load changes (PATCH, or a
-- target prompt answered "update"). It is part of the plan, never the log:
-- nothing here is read back into logged sets.
-- =============================================================================

CREATE TABLE variant_targets (
    id             INTEGER PRIMARY KEY,
    user_id        INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    variant_id     INTEGER NOT NULL REFERENCES variants (id) ON DELETE CASCADE,
    set_at         TEXT    NOT NULL,
    -- Straight weight × reps.
    target_weight  INTEGER CHECK (target_weight >= 0),
    -- Straight duration.
    target_seconds INTEGER CHECK (target_seconds >= 0),
    -- Drop: the step weights in step order, comma-separated integers.
    step_weights   TEXT
) STRICT;

CREATE INDEX variant_targets_variant ON variant_targets (variant_id, set_at);

-- Every existing variant starts its history with its current target.
INSERT INTO variant_targets (user_id, variant_id, set_at, target_weight, target_seconds, step_weights)
SELECT v.user_id, v.id, v.created_at, v.target_weight, v.target_seconds,
       (SELECT group_concat(target_weight, ',')
          FROM (SELECT target_weight FROM variant_steps s WHERE s.variant_id = v.id ORDER BY position))
  FROM variants v;
