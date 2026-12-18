package http

import (
	"context"
	"strconv"
	"time"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// nullableOf turns a pointer into a response field that is always present:
// the value, or JSON null. (An unset Nullable would marshal as the zero value.)
func nullableOf[T any](p *T) nullable.Nullable[T] {
	if p == nil {
		return nullable.NewNullNullable[T]()
	}
	return nullable.NewNullableWithValue(*p)
}

// nullableValue reads a request field: nil when it is null or left out.
func nullableValue[T any](n nullable.Nullable[T]) *T {
	if !n.IsSpecified() || n.IsNull() {
		return nil
	}
	v := n.MustGet()
	return &v
}

// userID returns the authenticated user's id. The auth middleware guarantees
// an identity on every /v1 route; ok is false only if it did not run. Every
// handler takes the user from here, never from the request.
func userID(ctx context.Context) (int64, bool) {
	id, ok := auth.FromContext(ctx)
	if !ok {
		return 0, false
	}
	n, err := strconv.ParseInt(id.ID, 10, 64)
	return n, err == nil
}

// parseID turns an opaque id from the request into a row id. A malformed id
// can't name any row, so it is store.ErrNotFound (404).
func parseID(id string) (int64, error) {
	n, err := strconv.ParseInt(id, 10, 64)
	if err != nil || n <= 0 {
		return 0, store.ErrNotFound
	}
	return n, nil
}

func fmtID(id int64) string { return strconv.FormatInt(id, 10) }

func fmtIDp(id *int64) *string {
	if id == nil {
		return nil
	}
	s := fmtID(*id)
	return &s
}

// parseIDs parses a list of ids; a malformed one is a 400 on field.
func parseIDs(field string, ids []string) ([]int64, error) {
	out := make([]int64, 0, len(ids))
	for _, s := range ids {
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil || n <= 0 {
			return nil, &store.ValidationError{Field: field, Issue: "contains an unknown id"}
		}
		out = append(out, n)
	}
	return out, nil
}

// parseOptID parses an optional id; a malformed one is a 400 on field.
func parseOptID(field string, id *string) (*int64, error) {
	if id == nil {
		return nil, nil
	}
	ids, err := parseIDs(field, []string{*id})
	if err != nil {
		return nil, err
	}
	return &ids[0], nil
}

// mustUser returns the authenticated user's id or an error answered as 401.
func mustUser(ctx context.Context) (int64, error) {
	uid, ok := userID(ctx)
	if !ok {
		return 0, errUnauthenticated
	}
	return uid, nil
}

// errUnauthenticated is answered as 401; the auth middleware makes it
// unreachable in practice.
var errUnauthenticated = &store.RuleError{Status: 401, Code: "unauthenticated", Message: "Missing, expired or invalid token."}

// tsOf parses a stored timestamp for a response; an unparseable one is nil.
func tsOf(s string) *time.Time {
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return nil
	}
	return &t
}

// dateOf turns a stored YYYY-MM-DD (or nil) into a nullable response date.
func dateOf(s *string) nullable.Nullable[api.Date] {
	if s == nil {
		return nullable.NewNullNullable[api.Date]()
	}
	t, err := time.Parse("2006-01-02", *s)
	if err != nil {
		return nullable.NewNullNullable[api.Date]()
	}
	return nullable.NewNullableWithValue(api.Date{Time: t})
}

func fmtIDs(ids []int64) []string {
	out := make([]string, len(ids))
	for i, id := range ids {
		out[i] = fmtID(id)
	}
	return out
}

// userAndID returns the authenticated user and the path id.
func userAndID(ctx context.Context, rawID string) (int64, int64, error) {
	uid, err := mustUser(ctx)
	if err != nil {
		return 0, 0, err
	}
	id, err := parseID(rawID)
	return uid, id, err
}
