package http

import (
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// newError builds the shared error body defined in the OpenAPI spec.
func newError(code api.ErrorErrorCode, message string) api.Error {
	var e api.Error
	e.Error.Code = code
	e.Error.Message = message
	return e
}

// writeError writes the shared error body with the given status.
func writeError(w http.ResponseWriter, status int, code api.ErrorErrorCode, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(newError(code, message))
}

func errType(err error) string { return fmt.Sprintf("%T", err) }

// validationError builds a 400 invalid_request body naming the bad field.
// store.ValidationError is reused for request checks done in handlers.
func validationError(ve *store.ValidationError) api.Error {
	e := newError(api.ErrorErrorCodeInvalidRequest, "Invalid "+ve.Field+": "+ve.Issue+".")
	e.Error.Details = &[]struct {
		Field string `json:"field"`
		Issue string `json:"issue"`
	}{{Field: ve.Field, Issue: ve.Issue}}
	return e
}

// weakPasswordError builds a 400 weak_password body naming the field.
func weakPasswordError(field, issue string) api.Error {
	e := newError(api.ErrorErrorCodeWeakPassword, "Choose a longer password: "+field+" "+issue+".")
	e.Error.Details = &[]struct {
		Field string `json:"field"`
		Issue string `json:"issue"`
	}{{Field: field, Issue: issue}}
	return e
}
