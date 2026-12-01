-- =============================================================================
-- Migration 0005: import review, commit and undo (M4, use case 12).
-- =============================================================================
-- An import is parsed on upload and kept in `payload` (JSON: the parsed rows
-- with their raw lines) until it is committed, so review and commit work on
-- exactly what was uploaded. The counts are filled in on commit and zeroed on
-- undo. `import_created` records every plan row an import created (exercises,
-- variations, variants, supersets, aliases) so undo can delete them, and only
-- them, once nothing else uses them. Workouts point at the import through
-- workouts.import_id (migration 0003) and go with it.

ALTER TABLE imports ADD COLUMN payload           TEXT;
ALTER TABLE imports ADD COLUMN has_dates         INTEGER NOT NULL DEFAULT 0 CHECK (has_dates IN (0, 1));
ALTER TABLE imports ADD COLUMN workouts          INTEGER NOT NULL DEFAULT 0;
ALTER TABLE imports ADD COLUMN entries           INTEGER NOT NULL DEFAULT 0;
ALTER TABLE imports ADD COLUMN sets              INTEGER NOT NULL DEFAULT 0;
ALTER TABLE imports ADD COLUMN problem_rows      INTEGER NOT NULL DEFAULT 0;
ALTER TABLE imports ADD COLUMN exercises_created INTEGER NOT NULL DEFAULT 0;
ALTER TABLE imports ADD COLUMN aliases_created   INTEGER NOT NULL DEFAULT 0;

CREATE TABLE import_created (
    import_id INTEGER NOT NULL,
    user_id   INTEGER NOT NULL,
    kind      TEXT    NOT NULL CHECK (kind IN ('exercise', 'variation', 'variant', 'superset', 'alias')),
    ref_id    INTEGER NOT NULL,
    PRIMARY KEY (import_id, kind, ref_id),
    FOREIGN KEY (import_id, user_id) REFERENCES imports (id, user_id) ON DELETE CASCADE
) STRICT;
