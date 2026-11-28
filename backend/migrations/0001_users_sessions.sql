-- =============================================================================
-- Migration 0001: users and sign-in sessions (root AGENTS.md §4, §5, §10)
-- =============================================================================
-- Plain SQL on purpose (no SQLite-only features beyond STRICT and COLLATE
-- NOCASE), so a later move to Postgres stays possible.

CREATE TABLE users (
    id                   INTEGER PRIMARY KEY,
    username             TEXT    NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(username)) > 0),
    -- argon2id, PHC-encoded. Never returned by the API or logged.
    password_hash        TEXT    NOT NULL,
    display_name         TEXT,
    role                 TEXT    NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
    must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
    weekly_goal          INTEGER NOT NULL DEFAULT 3 CHECK (weekly_goal BETWEEN 1 AND 7),
    -- False until the split is chosen at first sign-in (use case 14, M1).
    onboarded            INTEGER NOT NULL DEFAULT 0 CHECK (onboarded IN (0, 1)),
    created_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- One row per sign-in. Only the SHA-256 of the token is stored; deleting the
-- row signs that device out. Sessions last 30 days from created_at.
-- device_label is a short label derived from the user agent ("iPhone · Safari"),
-- never the raw user agent.
CREATE TABLE sessions (
    id           INTEGER PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash   BLOB    NOT NULL UNIQUE,
    device_label TEXT    NOT NULL DEFAULT 'Unknown device',
    created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_used_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_created_idx ON sessions (created_at);
