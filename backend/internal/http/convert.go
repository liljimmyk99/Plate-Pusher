package http

import (
	"context"
	"strconv"

	"github.com/oapi-codegen/nullable"

	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
)

// nullableOf turns a pointer into a response field that is always present:
// the value, or JSON null. (An unset Nullable would marshal as the zero value.)
func nullableOf[T any](p *T) nullable.Nullable[T] {
	if p == nil {
		return nullable.NewNullNullable[T]()
	}
	return nullable.NewNullableWithValue(*p)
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
