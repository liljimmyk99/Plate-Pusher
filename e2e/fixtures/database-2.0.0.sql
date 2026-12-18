-- A generic Plate Pusher 2.0.0 database (schema at migration 0011) for e2e/tests/upgrade.spec.ts.
-- Made once by arranging data through the real v2.0.0 API image, then `sqlite3 .dump`, with the
-- password hash blanked and sessions removed. Never edit it to follow a schema change.
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE schema_migrations (
		version TEXT PRIMARY KEY,
		applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
	) STRICT;
INSERT INTO schema_migrations VALUES('0001_users_sessions','2026-12-18T00:42:21.416Z');
INSERT INTO schema_migrations VALUES('0002_library','2026-12-18T00:42:21.417Z');
INSERT INTO schema_migrations VALUES('0003_workouts','2026-12-18T00:42:21.418Z');
INSERT INTO schema_migrations VALUES('0004_target_history','2026-12-18T00:42:21.418Z');
INSERT INTO schema_migrations VALUES('0005_imports','2026-12-18T00:42:21.421Z');
INSERT INTO schema_migrations VALUES('0006_exports','2026-12-18T00:42:21.421Z');
INSERT INTO schema_migrations VALUES('0007_import_routines','2026-12-18T00:42:21.422Z');
INSERT INTO schema_migrations VALUES('0008_variation_details','2026-12-18T00:42:21.423Z');
INSERT INTO schema_migrations VALUES('0009_to_failure','2026-12-18T00:42:21.425Z');
INSERT INTO schema_migrations VALUES('0010_import_edits','2026-12-18T00:42:21.426Z');
INSERT INTO schema_migrations VALUES('0011_share_imports','2026-12-18T00:42:21.427Z');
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
INSERT INTO users VALUES(1,'legacy-lifter','!',NULL,'member',0,3,1,'2026-12-18T00:42:24.596Z','2026-12-18T00:42:24.740Z');
CREATE TABLE sessions (
    id           INTEGER PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash   BLOB    NOT NULL UNIQUE,
    device_label TEXT    NOT NULL DEFAULT 'Unknown device',
    created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    last_used_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;
CREATE TABLE muscle_groups (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    -- Hidden from pickers; kept on exercises, history and analytics.
    deprecated INTEGER NOT NULL DEFAULT 0 CHECK (deprecated IN (0, 1)),
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (user_id, name),
    UNIQUE (id, user_id)
) STRICT;
INSERT INTO muscle_groups VALUES(1,1,'Legs',1,0,'2026-12-18T00:42:24.596Z');
INSERT INTO muscle_groups VALUES(2,1,'Chest',2,0,'2026-12-18T00:42:24.596Z');
INSERT INTO muscle_groups VALUES(3,1,'Back',3,0,'2026-12-18T00:42:24.596Z');
INSERT INTO muscle_groups VALUES(4,1,'Shoulders',4,0,'2026-12-18T00:42:24.596Z');
INSERT INTO muscle_groups VALUES(5,1,'Arms',5,0,'2026-12-18T00:42:24.596Z');
INSERT INTO muscle_groups VALUES(6,1,'Cardio',6,0,'2026-12-18T00:42:24.596Z');
CREATE TABLE exercises (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
    tracking   TEXT    NOT NULL DEFAULT 'weight_reps' CHECK (tracking IN ('weight_reps', 'duration')),
    load       TEXT    NOT NULL DEFAULT 'weighted' CHECK (load IN ('weighted', 'bodyweight', 'assisted')),
    -- How-to notes (form cues).
    notes      TEXT,
    archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (user_id, name),
    UNIQUE (id, user_id)
) STRICT;
INSERT INTO exercises VALUES(1,1,'Bench Press','weight_reps','weighted','Shoulder blades back',0,'2026-12-18T00:42:24.744Z','2026-12-18T00:42:24.744Z');
INSERT INTO exercises VALUES(2,1,'Dip','weight_reps','bodyweight',NULL,0,'2026-12-18T00:42:24.748Z','2026-12-18T00:42:24.748Z');
INSERT INTO exercises VALUES(3,1,'Pull-up','weight_reps','assisted','Full hang',0,'2026-12-18T00:42:24.749Z','2026-12-18T00:42:24.749Z');
INSERT INTO exercises VALUES(4,1,'Plank','duration','weighted',NULL,0,'2026-12-18T00:42:24.751Z','2026-12-18T00:42:24.751Z');
INSERT INTO exercises VALUES(5,1,'Lateral Raise','weight_reps','weighted',NULL,0,'2026-12-18T00:42:24.752Z','2026-12-18T00:42:24.752Z');
INSERT INTO exercises VALUES(6,1,'Bicep Curl','weight_reps','weighted',NULL,0,'2026-12-18T00:42:24.753Z','2026-12-18T00:42:24.753Z');
INSERT INTO exercises VALUES(7,1,'Tricep Pushdown','weight_reps','weighted',NULL,0,'2026-12-18T00:42:24.754Z','2026-12-18T00:42:24.754Z');
CREATE TABLE exercise_muscle_groups (
    exercise_id     INTEGER NOT NULL,
    muscle_group_id INTEGER NOT NULL,
    user_id         INTEGER NOT NULL,
    is_primary      INTEGER NOT NULL CHECK (is_primary IN (0, 1)),
    PRIMARY KEY (exercise_id, muscle_group_id),
    FOREIGN KEY (exercise_id, user_id) REFERENCES exercises (id, user_id) ON DELETE CASCADE,
    -- A group in use can't be deleted (409 muscle_group_in_use), only deprecated.
    FOREIGN KEY (muscle_group_id, user_id) REFERENCES muscle_groups (id, user_id)
) STRICT;
INSERT INTO exercise_muscle_groups VALUES(1,2,1,1);
INSERT INTO exercise_muscle_groups VALUES(1,4,1,0);
INSERT INTO exercise_muscle_groups VALUES(2,2,1,1);
INSERT INTO exercise_muscle_groups VALUES(3,3,1,1);
INSERT INTO exercise_muscle_groups VALUES(4,6,1,1);
INSERT INTO exercise_muscle_groups VALUES(5,4,1,1);
INSERT INTO exercise_muscle_groups VALUES(6,5,1,1);
INSERT INTO exercise_muscle_groups VALUES(7,5,1,1);
CREATE TABLE exercise_aliases (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL,
    exercise_id INTEGER NOT NULL,
    alias       TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(alias)) > 0),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (user_id, alias),
    FOREIGN KEY (exercise_id, user_id) REFERENCES exercises (id, user_id) ON DELETE CASCADE
) STRICT;
CREATE TABLE variations (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL,
    exercise_id INTEGER NOT NULL,
    name        TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
    sort_order  INTEGER NOT NULL DEFAULT 0,
    archived    INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), notes TEXT,
    UNIQUE (exercise_id, name),
    UNIQUE (id, user_id),
    UNIQUE (id, exercise_id),
    FOREIGN KEY (exercise_id, user_id) REFERENCES exercises (id, user_id) ON DELETE CASCADE
) STRICT;
INSERT INTO variations VALUES(1,1,1,'Standard',1,0,'2026-12-18T00:42:24.744Z',NULL);
INSERT INTO variations VALUES(2,1,1,'Incline',2,0,'2026-12-18T00:42:24.745Z','Bench at 30 degrees');
INSERT INTO variations VALUES(3,1,2,'Standard',1,0,'2026-12-18T00:42:24.748Z',NULL);
INSERT INTO variations VALUES(4,1,3,'Standard',1,0,'2026-12-18T00:42:24.749Z',NULL);
INSERT INTO variations VALUES(5,1,4,'Standard',1,0,'2026-12-18T00:42:24.751Z',NULL);
INSERT INTO variations VALUES(6,1,5,'Standard',1,0,'2026-12-18T00:42:24.752Z',NULL);
INSERT INTO variations VALUES(7,1,6,'Standard',1,0,'2026-12-18T00:42:24.753Z',NULL);
INSERT INTO variations VALUES(8,1,7,'Standard',1,0,'2026-12-18T00:42:24.754Z',NULL);
CREATE TABLE supersets (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT,
    archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (id, user_id)
) STRICT;
INSERT INTO supersets VALUES(1,1,'Arm finisher',0,'2026-12-18T00:42:24.761Z','2026-12-18T00:42:24.762Z');
CREATE TABLE variants (
    id             INTEGER PRIMARY KEY,
    user_id        INTEGER NOT NULL,
    exercise_id    INTEGER NOT NULL,
    variation_id   INTEGER NOT NULL,
    superset_id    INTEGER,
    style          TEXT    NOT NULL CHECK (style IN ('straight', 'drop')),
    sets           INTEGER NOT NULL CHECK (sets BETWEEN 1 AND 99),
    reps           INTEGER CHECK (reps BETWEEN 1 AND 999),
    scheme_key     TEXT    NOT NULL CHECK (length(scheme_key) > 0),
    target_weight  INTEGER CHECK (target_weight >= 0),
    target_seconds INTEGER CHECK (target_seconds >= 1),
    archived       INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), to_failure INTEGER NOT NULL DEFAULT 0 CHECK (to_failure IN (0, 1)),
    UNIQUE (id, user_id),
    UNIQUE (id, superset_id),
    FOREIGN KEY (exercise_id, user_id) REFERENCES exercises (id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (variation_id, exercise_id) REFERENCES variations (id, exercise_id) ON DELETE CASCADE,
    FOREIGN KEY (superset_id, user_id) REFERENCES supersets (id, user_id) ON DELETE CASCADE
) STRICT;
INSERT INTO variants VALUES(1,1,1,1,NULL,'straight',3,8,'3x8',13500,NULL,0,'2026-12-18T00:42:24.755Z','2026-12-18T00:42:24.755Z',0);
INSERT INTO variants VALUES(2,1,1,2,NULL,'straight',3,10,'3x10',9500,NULL,0,'2026-12-18T00:42:24.757Z','2026-12-18T00:42:24.757Z',0);
INSERT INTO variants VALUES(3,1,2,3,NULL,'straight',3,10,'3x10',0,NULL,0,'2026-12-18T00:42:24.758Z','2026-12-18T00:42:24.758Z',0);
INSERT INTO variants VALUES(4,1,3,4,NULL,'straight',3,8,'3x8',4000,NULL,0,'2026-12-18T00:42:24.759Z','2026-12-18T00:42:24.759Z',0);
INSERT INTO variants VALUES(5,1,4,5,NULL,'straight',2,NULL,'2',NULL,60,0,'2026-12-18T00:42:24.760Z','2026-12-18T00:42:24.760Z',0);
INSERT INTO variants VALUES(6,1,5,6,NULL,'drop',1,NULL,'1x12>10',NULL,NULL,0,'2026-12-18T00:42:24.761Z','2026-12-18T00:42:24.761Z',0);
INSERT INTO variants VALUES(7,1,6,7,1,'straight',2,12,'2x12',3000,NULL,0,'2026-12-18T00:42:24.761Z','2026-12-18T00:42:24.761Z',0);
INSERT INTO variants VALUES(8,1,7,8,1,'straight',2,12,'2x12',5000,NULL,0,'2026-12-18T00:42:24.762Z','2026-12-18T00:42:24.762Z',0);
CREATE TABLE superset_members (
    superset_id INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    position    INTEGER NOT NULL CHECK (position >= 1),
    variant_id  INTEGER NOT NULL,
    PRIMARY KEY (superset_id, position),
    UNIQUE (superset_id, variant_id),
    FOREIGN KEY (superset_id, user_id) REFERENCES supersets (id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (variant_id, superset_id) REFERENCES variants (id, superset_id) ON DELETE CASCADE
) STRICT;
INSERT INTO superset_members VALUES(1,1,1,7);
INSERT INTO superset_members VALUES(1,1,2,8);
CREATE TABLE routine_groups (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT    NOT NULL COLLATE NOCASE CHECK (length(trim(name)) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (user_id, name),
    UNIQUE (id, user_id)
) STRICT;
INSERT INTO routine_groups VALUES(1,1,'Push',1,'2026-12-18T00:42:24.740Z');
INSERT INTO routine_groups VALUES(2,1,'Pull',2,'2026-12-18T00:42:24.740Z');
INSERT INTO routine_groups VALUES(3,1,'Legs',3,'2026-12-18T00:42:24.740Z');
CREATE TABLE routines (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    group_id   INTEGER REFERENCES routine_groups (id) ON DELETE SET NULL,
    name       TEXT    NOT NULL CHECK (length(trim(name)) > 0),
    sort_order INTEGER NOT NULL DEFAULT 0,
    notes      TEXT,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (id, user_id)
) STRICT;
INSERT INTO routines VALUES(1,1,1,'Push A',1,NULL,'2026-12-18T00:42:24.763Z','2026-12-18T00:42:24.763Z');
INSERT INTO routines VALUES(2,1,2,'Pull A',1,NULL,'2026-12-18T00:42:24.765Z','2026-12-18T00:42:24.765Z');
CREATE TABLE routine_items (
    id          INTEGER PRIMARY KEY,
    routine_id  INTEGER NOT NULL,
    user_id     INTEGER NOT NULL,
    position    INTEGER NOT NULL CHECK (position >= 1),
    variant_id  INTEGER,
    superset_id INTEGER,
    CHECK ((variant_id IS NULL) <> (superset_id IS NULL)),
    UNIQUE (routine_id, position),
    FOREIGN KEY (routine_id, user_id) REFERENCES routines (id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (variant_id, user_id) REFERENCES variants (id, user_id),
    FOREIGN KEY (superset_id, user_id) REFERENCES supersets (id, user_id)
) STRICT;
INSERT INTO routine_items VALUES(1,1,1,1,1,NULL);
INSERT INTO routine_items VALUES(2,1,1,2,2,NULL);
INSERT INTO routine_items VALUES(3,1,1,3,3,NULL);
INSERT INTO routine_items VALUES(4,1,1,4,6,NULL);
INSERT INTO routine_items VALUES(5,1,1,5,NULL,1);
INSERT INTO routine_items VALUES(6,2,1,1,4,NULL);
INSERT INTO routine_items VALUES(7,2,1,2,5,NULL);
CREATE TABLE workouts (
    id           INTEGER PRIMARY KEY,
    user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    routine_id   INTEGER REFERENCES routines (id) ON DELETE SET NULL,
    routine_name TEXT,
    date         TEXT    NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
    started_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    finished_at  TEXT,
    notes        TEXT,
    import_id    INTEGER,
    UNIQUE (id, user_id),
    FOREIGN KEY (import_id, user_id) REFERENCES imports (id, user_id) ON DELETE CASCADE
) STRICT;
INSERT INTO workouts VALUES(1,1,1,'Push A','2026-11-02','2026-12-18T00:42:24.766Z','2026-12-18T00:42:24.777Z',NULL,NULL);
INSERT INTO workouts VALUES(2,1,2,'Pull A','2026-11-04','2026-12-18T00:42:24.781Z','2026-12-18T00:42:24.784Z',NULL,NULL);
INSERT INTO workouts VALUES(3,1,1,'Push A','2026-11-09','2026-12-18T00:42:24.787Z','2026-12-18T00:42:24.802Z',NULL,NULL);
INSERT INTO workouts VALUES(4,1,2,'Pull A','2026-11-11','2026-12-18T00:42:24.808Z','2026-12-18T00:42:24.815Z',NULL,NULL);
INSERT INTO workouts VALUES(5,1,NULL,NULL,'2026-11-13','2026-12-18T00:42:24.819Z','2026-12-18T00:42:24.822Z',NULL,NULL);
CREATE TABLE workout_entries (
    id                      INTEGER PRIMARY KEY,
    workout_id              INTEGER NOT NULL,
    user_id                 INTEGER NOT NULL,
    position                INTEGER NOT NULL CHECK (position >= 1),
    variant_id              INTEGER,
    superset_id             INTEGER,
    status                  TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'skipped')),
    swapped_from_variant_id INTEGER,
    ad_hoc                  INTEGER NOT NULL DEFAULT 0 CHECK (ad_hoc IN (0, 1)),
    notes                   TEXT,
    target_decision         TEXT CHECK (target_decision IN ('update', 'keep')),
    CHECK ((variant_id IS NULL) <> (superset_id IS NULL)),
    CHECK (swapped_from_variant_id IS NULL OR variant_id IS NOT NULL),
    UNIQUE (id, user_id),
    UNIQUE (workout_id, position),
    FOREIGN KEY (workout_id, user_id) REFERENCES workouts (id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (variant_id, user_id) REFERENCES variants (id, user_id),
    FOREIGN KEY (superset_id, user_id) REFERENCES supersets (id, user_id),
    FOREIGN KEY (swapped_from_variant_id, user_id) REFERENCES variants (id, user_id)
) STRICT;
INSERT INTO workout_entries VALUES(1,1,1,1,1,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(2,1,1,2,2,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(3,1,1,3,3,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(4,1,1,4,6,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(5,1,1,5,NULL,1,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(6,2,1,1,4,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(7,2,1,2,5,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(8,3,1,1,1,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(9,3,1,2,2,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(10,3,1,3,3,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(11,3,1,4,6,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(12,3,1,5,NULL,1,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(13,4,1,1,4,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(14,4,1,2,5,NULL,'done',NULL,0,NULL,NULL);
INSERT INTO workout_entries VALUES(15,5,1,1,1,NULL,'done',NULL,1,NULL,NULL);
CREATE TABLE logged_sets (
    id           INTEGER PRIMARY KEY,
    user_id      INTEGER NOT NULL,
    entry_id     INTEGER NOT NULL,
    variant_id   INTEGER NOT NULL,
    set_number   INTEGER NOT NULL CHECK (set_number >= 1),
    round_number INTEGER CHECK (round_number >= 1),
    client_id    TEXT CHECK (client_id IS NULL OR length(client_id) BETWEEN 1 AND 64),
    created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (id, user_id),
    UNIQUE (entry_id, variant_id, set_number),
    UNIQUE (entry_id, client_id),
    FOREIGN KEY (entry_id, user_id) REFERENCES workout_entries (id, user_id) ON DELETE CASCADE,
    -- No cascade: a variant with logged sets can't be deleted, only archived.
    FOREIGN KEY (variant_id, user_id) REFERENCES variants (id, user_id)
) STRICT;
INSERT INTO logged_sets VALUES(1,1,1,1,1,NULL,NULL,'2026-12-18T00:42:24.768Z','2026-12-18T00:42:24.768Z');
INSERT INTO logged_sets VALUES(2,1,2,2,1,NULL,NULL,'2026-12-18T00:42:24.769Z','2026-12-18T00:42:24.769Z');
INSERT INTO logged_sets VALUES(3,1,3,3,1,NULL,NULL,'2026-12-18T00:42:24.771Z','2026-12-18T00:42:24.771Z');
INSERT INTO logged_sets VALUES(4,1,4,6,1,NULL,NULL,'2026-12-18T00:42:24.773Z','2026-12-18T00:42:24.773Z');
INSERT INTO logged_sets VALUES(5,1,5,7,1,1,NULL,'2026-12-18T00:42:24.774Z','2026-12-18T00:42:24.774Z');
INSERT INTO logged_sets VALUES(6,1,5,8,1,1,NULL,'2026-12-18T00:42:24.775Z','2026-12-18T00:42:24.775Z');
INSERT INTO logged_sets VALUES(7,1,6,4,1,NULL,NULL,'2026-12-18T00:42:24.782Z','2026-12-18T00:42:24.782Z');
INSERT INTO logged_sets VALUES(8,1,7,5,1,NULL,NULL,'2026-12-18T00:42:24.783Z','2026-12-18T00:42:24.783Z');
INSERT INTO logged_sets VALUES(9,1,8,1,1,NULL,NULL,'2026-12-18T00:42:24.789Z','2026-12-18T00:42:24.789Z');
INSERT INTO logged_sets VALUES(10,1,9,2,1,NULL,NULL,'2026-12-18T00:42:24.791Z','2026-12-18T00:42:24.791Z');
INSERT INTO logged_sets VALUES(11,1,10,3,1,NULL,NULL,'2026-12-18T00:42:24.793Z','2026-12-18T00:42:24.793Z');
INSERT INTO logged_sets VALUES(12,1,11,6,1,NULL,NULL,'2026-12-18T00:42:24.795Z','2026-12-18T00:42:24.795Z');
INSERT INTO logged_sets VALUES(13,1,12,7,1,1,NULL,'2026-12-18T00:42:24.796Z','2026-12-18T00:42:24.796Z');
INSERT INTO logged_sets VALUES(14,1,12,8,1,1,NULL,'2026-12-18T00:42:24.798Z','2026-12-18T00:42:24.798Z');
INSERT INTO logged_sets VALUES(15,1,8,1,2,NULL,NULL,'2026-12-18T00:42:24.800Z','2026-12-18T00:42:24.800Z');
INSERT INTO logged_sets VALUES(16,1,13,4,1,NULL,NULL,'2026-12-18T00:42:24.811Z','2026-12-18T00:42:24.811Z');
INSERT INTO logged_sets VALUES(17,1,14,5,1,NULL,NULL,'2026-12-18T00:42:24.812Z','2026-12-18T00:42:24.812Z');
INSERT INTO logged_sets VALUES(18,1,13,4,2,NULL,NULL,'2026-12-18T00:42:24.813Z','2026-12-18T00:42:24.813Z');
INSERT INTO logged_sets VALUES(19,1,15,1,1,NULL,NULL,'2026-12-18T00:42:24.820Z','2026-12-18T00:42:24.820Z');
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
INSERT INTO variant_targets VALUES(1,1,1,'2026-12-18T00:42:24.756Z',13500,NULL,NULL);
INSERT INTO variant_targets VALUES(2,1,2,'2026-12-18T00:42:24.757Z',9500,NULL,NULL);
INSERT INTO variant_targets VALUES(3,1,3,'2026-12-18T00:42:24.758Z',0,NULL,NULL);
INSERT INTO variant_targets VALUES(4,1,4,'2026-12-18T00:42:24.759Z',4000,NULL,NULL);
INSERT INTO variant_targets VALUES(5,1,5,'2026-12-18T00:42:24.760Z',NULL,60,NULL);
INSERT INTO variant_targets VALUES(6,1,6,'2026-12-18T00:42:24.761Z',NULL,NULL,'2000,1500');
INSERT INTO variant_targets VALUES(7,1,7,'2026-12-18T00:42:24.762Z',3000,NULL,NULL);
INSERT INTO variant_targets VALUES(8,1,8,'2026-12-18T00:42:24.762Z',5000,NULL,NULL);
CREATE TABLE export_log (
    user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind        TEXT    NOT NULL CHECK (kind IN ('workouts_csv', 'backup_json')),
    exported_at TEXT    NOT NULL,
    PRIMARY KEY (user_id, kind)
) STRICT;
CREATE TABLE IF NOT EXISTS "import_created" (
    import_id INTEGER NOT NULL,
    user_id   INTEGER NOT NULL,
    kind      TEXT    NOT NULL CHECK (kind IN ('exercise', 'variation', 'variant', 'superset', 'alias', 'routine')),
    ref_id    INTEGER NOT NULL,
    PRIMARY KEY (import_id, kind, ref_id),
    FOREIGN KEY (import_id, user_id) REFERENCES imports (id, user_id) ON DELETE CASCADE
) STRICT;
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
INSERT INTO variation_muscle_groups VALUES(2,2,1,1);
INSERT INTO variation_muscle_groups VALUES(2,5,1,0);
CREATE TABLE IF NOT EXISTS "variant_steps" (
    variant_id    INTEGER NOT NULL REFERENCES variants (id) ON DELETE CASCADE,
    position      INTEGER NOT NULL CHECK (position >= 1),
    reps          INTEGER CHECK (reps BETWEEN 1 AND 999),
    target_weight INTEGER NOT NULL CHECK (target_weight >= 0),
    to_failure    INTEGER NOT NULL DEFAULT 0 CHECK (to_failure IN (0, 1)),
    CHECK ((reps IS NULL) = (to_failure = 1)),
    PRIMARY KEY (variant_id, position)
) STRICT;
INSERT INTO variant_steps VALUES(6,1,12,2000,0);
INSERT INTO variant_steps VALUES(6,2,10,1500,0);
CREATE TABLE IF NOT EXISTS "set_segments" (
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
INSERT INTO set_segments VALUES(1,1,13500,8,NULL,0);
INSERT INTO set_segments VALUES(2,1,9500,10,NULL,0);
INSERT INTO set_segments VALUES(3,1,0,10,NULL,0);
INSERT INTO set_segments VALUES(4,1,2000,12,NULL,0);
INSERT INTO set_segments VALUES(4,2,1500,10,NULL,0);
INSERT INTO set_segments VALUES(5,1,3000,12,NULL,0);
INSERT INTO set_segments VALUES(6,1,5000,12,NULL,0);
INSERT INTO set_segments VALUES(7,1,4000,8,NULL,0);
INSERT INTO set_segments VALUES(8,1,0,NULL,60,0);
INSERT INTO set_segments VALUES(9,1,14000,8,NULL,0);
INSERT INTO set_segments VALUES(10,1,10000,10,NULL,0);
INSERT INTO set_segments VALUES(11,1,500,10,NULL,0);
INSERT INTO set_segments VALUES(12,1,2000,12,NULL,0);
INSERT INTO set_segments VALUES(12,2,1500,10,NULL,0);
INSERT INTO set_segments VALUES(13,1,3250,12,NULL,0);
INSERT INTO set_segments VALUES(14,1,5250,12,NULL,0);
INSERT INTO set_segments VALUES(15,1,13500,NULL,NULL,1);
INSERT INTO set_segments VALUES(16,1,3500,8,NULL,0);
INSERT INTO set_segments VALUES(17,1,0,NULL,65,0);
INSERT INTO set_segments VALUES(18,1,4000,NULL,NULL,1);
INSERT INTO set_segments VALUES(19,1,14500,5,NULL,0);
INSERT INTO set_segments VALUES(19,2,12500,5,NULL,0);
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
CREATE TABLE IF NOT EXISTS "imports" (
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
CREATE TRIGGER routines_group_same_user_insert BEFORE INSERT ON routines
WHEN NEW.group_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM routine_groups g WHERE g.id = NEW.group_id AND g.user_id = NEW.user_id)
BEGIN
    SELECT RAISE(ABORT, 'routine group belongs to another user');
END;
CREATE TRIGGER routines_group_same_user_update BEFORE UPDATE OF group_id, user_id ON routines
WHEN NEW.group_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM routine_groups g WHERE g.id = NEW.group_id AND g.user_id = NEW.user_id)
BEGIN
    SELECT RAISE(ABORT, 'routine group belongs to another user');
END;
CREATE TRIGGER routine_items_isolated_variant BEFORE INSERT ON routine_items
WHEN NEW.variant_id IS NOT NULL
 AND EXISTS (SELECT 1 FROM variants v WHERE v.id = NEW.variant_id AND v.superset_id IS NOT NULL)
BEGIN
    SELECT RAISE(ABORT, 'routine item variant must be isolated');
END;
CREATE TRIGGER workouts_routine_same_user_insert BEFORE INSERT ON workouts
WHEN NEW.routine_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM routines r WHERE r.id = NEW.routine_id AND r.user_id = NEW.user_id)
BEGIN
    SELECT RAISE(ABORT, 'routine belongs to another user');
END;
CREATE TRIGGER workouts_routine_same_user_update BEFORE UPDATE OF routine_id, user_id ON workouts
WHEN NEW.routine_id IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM routines r WHERE r.id = NEW.routine_id AND r.user_id = NEW.user_id)
BEGIN
    SELECT RAISE(ABORT, 'routine belongs to another user');
END;
CREATE TRIGGER workout_entries_isolated_variant_insert BEFORE INSERT ON workout_entries
WHEN NEW.variant_id IS NOT NULL
 AND EXISTS (SELECT 1 FROM variants v WHERE v.id = NEW.variant_id AND v.superset_id IS NOT NULL)
BEGIN
    SELECT RAISE(ABORT, 'workout entry variant must be isolated');
END;
CREATE TRIGGER workout_entries_isolated_variant_update BEFORE UPDATE OF variant_id ON workout_entries
WHEN NEW.variant_id IS NOT NULL
 AND EXISTS (SELECT 1 FROM variants v WHERE v.id = NEW.variant_id AND v.superset_id IS NOT NULL)
BEGIN
    SELECT RAISE(ABORT, 'workout entry variant must be isolated');
END;
CREATE TRIGGER variants_no_delete_with_history BEFORE DELETE ON variants
WHEN EXISTS (SELECT 1 FROM logged_sets s WHERE s.variant_id = OLD.id)
  OR EXISTS (SELECT 1 FROM workout_entries e WHERE e.variant_id = OLD.id OR e.swapped_from_variant_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'variant has history');
END;
CREATE TRIGGER supersets_no_delete_with_history BEFORE DELETE ON supersets
WHEN EXISTS (SELECT 1 FROM workout_entries e WHERE e.superset_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'superset has history');
END;
CREATE TRIGGER exercises_load_locked BEFORE UPDATE OF load, tracking ON exercises
WHEN (NEW.load <> OLD.load OR NEW.tracking <> OLD.tracking)
 AND EXISTS (SELECT 1 FROM logged_sets s JOIN variants v ON v.id = s.variant_id WHERE v.exercise_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'exercise has logged sets');
END;
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_created_idx ON sessions (created_at);
CREATE UNIQUE INDEX exercise_muscle_groups_one_primary ON exercise_muscle_groups (exercise_id) WHERE is_primary = 1;
CREATE INDEX exercise_muscle_groups_group_idx ON exercise_muscle_groups (muscle_group_id);
CREATE UNIQUE INDEX variants_isolated_scheme ON variants (variation_id, style, scheme_key) WHERE superset_id IS NULL;
CREATE UNIQUE INDEX variants_superset_scheme ON variants (superset_id, variation_id, style, scheme_key) WHERE superset_id IS NOT NULL;
CREATE INDEX variants_exercise_idx ON variants (exercise_id);
CREATE INDEX routines_user_group_idx ON routines (user_id, group_id, sort_order);
CREATE INDEX routine_items_variant_idx ON routine_items (variant_id);
CREATE INDEX routine_items_superset_idx ON routine_items (superset_id);
CREATE UNIQUE INDEX workouts_one_in_progress ON workouts (user_id) WHERE finished_at IS NULL;
CREATE INDEX workouts_user_date_idx ON workouts (user_id, date, id);
CREATE INDEX workouts_routine_idx ON workouts (routine_id);
CREATE INDEX workout_entries_variant_idx ON workout_entries (variant_id);
CREATE INDEX workout_entries_superset_idx ON workout_entries (superset_id);
CREATE INDEX workout_entries_swapped_idx ON workout_entries (swapped_from_variant_id);
CREATE INDEX logged_sets_variant_idx ON logged_sets (variant_id);
CREATE INDEX variant_targets_variant ON variant_targets (variant_id, set_at);
CREATE UNIQUE INDEX variation_muscle_groups_one_primary ON variation_muscle_groups (variation_id) WHERE is_primary = 1;
CREATE INDEX variation_muscle_groups_group_idx ON variation_muscle_groups (muscle_group_id);
COMMIT;
