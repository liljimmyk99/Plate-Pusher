-- migrate: rebuild
-- =============================================================================
-- Migration 0011: a share file import (use case 21) is an import with format
-- 'share'.
-- =============================================================================
-- SQLite can't widen a CHECK in place, so imports is rebuilt (the runner turns
-- foreign keys off for this recipe, so workouts, import_created and
-- import_edits keep pointing at it). import_created already allows 'routine'
-- (migration 0007).

CREATE TABLE imports_new (
    id                INTEGER PRIMARY KEY,
    user_id           INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    file_name         TEXT    NOT NULL,
    format            TEXT    NOT NULL CHECK (format IN ('markdown', 'xlsx', 'csv', 'share')),
    status            TEXT    NOT NULL DEFAULT 'review',
    created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    payload           TEXT,
    has_dates         INTEGER NOT NULL DEFAULT 0 CHECK (has_dates IN (0, 1)),
    workouts          INTEGER NOT NULL DEFAULT 0,
    entries           INTEGER NOT NULL DEFAULT 0,
    sets              INTEGER NOT NULL DEFAULT 0,
    problem_rows      INTEGER NOT NULL DEFAULT 0,
    exercises_created INTEGER NOT NULL DEFAULT 0,
    aliases_created   INTEGER NOT NULL DEFAULT 0,
    routines_created  INTEGER NOT NULL DEFAULT 0,
    skipped_rows      INTEGER NOT NULL DEFAULT 0 CHECK (skipped_rows >= 0),
    UNIQUE (id, user_id)
) STRICT;
INSERT INTO imports_new (id, user_id, file_name, format, status, created_at, updated_at, payload, has_dates, workouts, entries, sets,
                         problem_rows, exercises_created, aliases_created, routines_created, skipped_rows)
SELECT id, user_id, file_name, format, status, created_at, updated_at, payload, has_dates, workouts, entries, sets,
       problem_rows, exercises_created, aliases_created, routines_created, skipped_rows FROM imports;
DROP TABLE imports;
ALTER TABLE imports_new RENAME TO imports;
