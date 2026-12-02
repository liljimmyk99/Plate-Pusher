-- =============================================================================
-- Migration 0007: an import can also save a routine (M4, use case 12).
-- =============================================================================
-- import_created gains the kind 'routine' (SQLite can't widen a CHECK in
-- place, so the table is rebuilt; nothing references it). The routine rows
-- themselves are the ordinary routines/routine_items tables.

CREATE TABLE import_created_new (
    import_id INTEGER NOT NULL,
    user_id   INTEGER NOT NULL,
    kind      TEXT    NOT NULL CHECK (kind IN ('exercise', 'variation', 'variant', 'superset', 'alias', 'routine')),
    ref_id    INTEGER NOT NULL,
    PRIMARY KEY (import_id, kind, ref_id),
    FOREIGN KEY (import_id, user_id) REFERENCES imports (id, user_id) ON DELETE CASCADE
) STRICT;
INSERT INTO import_created_new (import_id, user_id, kind, ref_id) SELECT import_id, user_id, kind, ref_id FROM import_created;
DROP TABLE import_created;
ALTER TABLE import_created_new RENAME TO import_created;

ALTER TABLE imports ADD COLUMN routines_created INTEGER NOT NULL DEFAULT 0;
