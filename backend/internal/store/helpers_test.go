package store

import (
	"database/sql"
	"testing"
)

// testDBHandle wraps a test database for the store's own tests.
type testDBHandle struct{ db *sql.DB }

// newTestDBHandle returns a handle on a new migrated test database, closed when
// t ends.
func newTestDBHandle(t testing.TB) *testDBHandle { return &testDBHandle{db: NewTestDB(t)} }
