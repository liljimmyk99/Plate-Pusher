package http

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"github.com/liljimmyk99/plate-pusher/backend/internal/api"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// newError returns the shared error body defined in the OpenAPI spec, with
// this code and message.
func newError(code api.ErrorErrorCode, message string) api.Error {
	var e api.Error
	e.Error.Code = code
	e.Error.Message = message
	return e
}

// writeError writes the shared error body to w with the given status, code and
// message.
func writeError(w http.ResponseWriter, status int, code api.ErrorErrorCode, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(newError(code, message))
}

// errType returns the Go type of err, the only thing about an unexpected error
// that is logged.
func errType(err error) string { return fmt.Sprintf("%T", err) }

// validationError returns a 400 invalid_request body naming the bad field in
// ve. store.ValidationError is reused for request checks done in handlers.
func validationError(ve *store.ValidationError) api.Error {
	e := newError(api.ErrorErrorCodeInvalidRequest, "Invalid "+ve.Field+": "+ve.Issue+".")
	e.Error.Details = &[]struct {
		Field string `json:"field"`
		Issue string `json:"issue"`
	}{{Field: ve.Field, Issue: ve.Issue}}
	return e
}

// weakPasswordError returns a 400 weak_password body naming the field and the
// issue with it.
func weakPasswordError(field, issue string) api.Error {
	e := newError(api.ErrorErrorCodeWeakPassword, "Choose a longer password: "+field+" "+issue+".")
	e.Error.Details = &[]struct {
		Field string `json:"field"`
		Issue string `json:"issue"`
	}{{Field: field, Issue: issue}}
	return e
}

// writeStoreError writes err to w if it is one of the store's business-rule
// errors, which handlers return as plain errors: ErrNotFound (404),
// ValidationError (400) and RuleError (its own status and code). It reports
// whether it wrote one.
func writeStoreError(w http.ResponseWriter, err error) bool {
	var ve *store.ValidationError
	var re *store.RuleError
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, api.ErrorErrorCodeNotFound, "Not found.")
	case errors.As(err, &ve):
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(validationError(ve))
	case errors.As(err, &re):
		e := newError(api.ErrorErrorCode(re.Code), re.Message)
		if re.Field != "" {
			e.Error.Details = &[]struct {
				Field string `json:"field"`
				Issue string `json:"issue"`
			}{{Field: re.Field, Issue: re.Issue}}
		}
		if len(re.Details) > 0 {
			ds := make([]struct {
				Field string `json:"field"`
				Issue string `json:"issue"`
			}, len(re.Details))
			for i, d := range re.Details {
				ds[i].Field, ds[i].Issue = d.Field, d.Issue
			}
			e.Error.Details = &ds
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(re.Status)
		_ = json.NewEncoder(w).Encode(e)
	default:
		return false
	}
	return true
}
