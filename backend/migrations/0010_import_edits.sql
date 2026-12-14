-- =============================================================================
-- Migration 0010: editing rows in import review (use case 12): skip, and a step
-- history for undo and redo.
-- =============================================================================
-- imports.skipped_rows counts the rows left out during review (the mark itself
-- is in the payload).
--
-- import_edits is one row per review action. `rows` holds the *other* side of
-- the step, as a JSON array of parsed rows: undo and redo swap them with the
-- live rows, so one snapshot serves both. It holds cell contents, so it is
-- deleted on commit and, with the import, on cancel. rows_changed is the number
-- of snapshots, which the history caps count.

ALTER TABLE imports ADD COLUMN skipped_rows INTEGER NOT NULL DEFAULT 0 CHECK (skipped_rows >= 0);

CREATE TABLE import_edits (
    id           INTEGER PRIMARY KEY,
    import_id    INTEGER NOT NULL,
    user_id      INTEGER NOT NULL,
    seq          INTEGER NOT NULL CHECK (seq >= 1),
    action       TEXT    NOT NULL CHECK (action IN ('edit', 'skip', 'restore', 'revert')),
    fields       TEXT    NOT NULL DEFAULT '[]', -- JSON array of the cells an edit set
    rows_changed INTEGER NOT NULL CHECK (rows_changed >= 1),
    rows         TEXT    NOT NULL,
    undone       INTEGER NOT NULL DEFAULT 0 CHECK (undone IN (0, 1)),
    created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (import_id, seq),
    FOREIGN KEY (import_id, user_id) REFERENCES imports (id, user_id) ON DELETE CASCADE
) STRICT;
