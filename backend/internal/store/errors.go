package store

import (
	"errors"

	"modernc.org/sqlite"
)

// Errors the store returns for business rules. The HTTP layer maps them to the
// spec's error codes; messages are safe to show.
var (
	// ErrNotFound: no such row for this user (another user's rows included).
	ErrNotFound = errors.New("not found")
)

// ValidationError is an input that fails a rule (400 invalid_request).
type ValidationError struct {
	Field string
	Issue string
}

func (e *ValidationError) Error() string { return e.Field + " " + e.Issue }

func invalid(field, issue string) error { return &ValidationError{Field: field, Issue: issue} }

// sqliteCode returns the extended SQLite result code of err, or 0.
func sqliteCode(err error) int {
	var se *sqlite.Error
	if errors.As(err, &se) {
		return se.Code()
	}
	return 0
}

// RuleError is a request that breaks a rule about existing data. Status is
// the HTTP status (409 for conflicts, 400 for invalid shapes) and Code the
// spec's error code; Message is safe to show.
type RuleError struct {
	Status  int
	Code    string
	Message string
	// Field and Issue, when set, become the error's details entry.
	Field, Issue string
	// Details are further details entries (for example every pending name).
	Details []ErrorDetail
}

// ErrorDetail is one field-level detail of an error body.
type ErrorDetail struct{ Field, Issue string }

func (e *RuleError) Error() string { return e.Code }

func conflict(code, message string) error { return &RuleError{Status: 409, Code: code, Message: message} }

func badRequest(code, message string) error { return &RuleError{Status: 400, Code: code, Message: message} }

// isUniqueViolation reports a UNIQUE or PRIMARY KEY constraint failure.
func isUniqueViolation(err error) bool {
	c := sqliteCode(err)
	return c == 2067 || c == 1555 // SQLITE_CONSTRAINT_UNIQUE, SQLITE_CONSTRAINT_PRIMARYKEY
}

// isFKViolation reports a FOREIGN KEY constraint failure.
func isFKViolation(err error) bool { return sqliteCode(err) == 787 }
