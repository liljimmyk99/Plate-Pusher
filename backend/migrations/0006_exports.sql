-- =============================================================================
-- Migration 0006: when each export was last made (M4, use case 17).
-- =============================================================================
-- Exports are read-only: nothing about their contents is stored. Only the kind
-- and the time of the user's most recent export are kept, so Settings can say
-- "Last exported …".

CREATE TABLE export_log (
    user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind        TEXT    NOT NULL CHECK (kind IN ('workouts_csv', 'backup_json')),
    exported_at TEXT    NOT NULL,
    PRIMARY KEY (user_id, kind)
) STRICT;
