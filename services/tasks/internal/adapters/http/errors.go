package httpapi

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

// Códigos de error del contrato (tasks.yaml, esquema Error).
const (
	codeInvalidRequest   = "invalid_request"
	codeUnauthorized     = "unauthorized"
	codeTaskNotFound     = "task_not_found"
	codeValidationFailed = "validation_failed"
	codeInternalError    = "internal_error"
)

type errorBody struct {
	Code    string        `json:"code"`
	Message string        `json:"message"`
	Details []detailField `json:"details,omitempty"`
}

type detailField struct {
	Field   string `json:"field"`
	Message string `json:"message"`
}

// badRequestError es una petición mal formada (400), no una regla de dominio.
type badRequestError struct{ msg string }

func (e *badRequestError) Error() string { return e.msg }

func badRequest(msg string) error { return &badRequestError{msg: msg} }

// writeError traduce un error del núcleo al esquema Error del contrato. Los
// errores desconocidos son 500 con mensaje genérico: el detalle solo va al log.
func writeError(w http.ResponseWriter, log *slog.Logger, r *http.Request, err error) {
	var (
		br *badRequestError
		ve *domain.ValidationError
	)
	switch {
	case errors.As(err, &br):
		writeJSON(w, http.StatusBadRequest, errorBody{Code: codeInvalidRequest, Message: br.msg})
	case errors.As(err, &ve):
		details := make([]detailField, 0, len(ve.Fields))
		for _, f := range ve.Fields {
			details = append(details, detailField{Field: f.Field, Message: f.Message})
		}
		writeJSON(w, http.StatusUnprocessableEntity, errorBody{Code: codeValidationFailed, Message: "datos inválidos", Details: details})
	case errors.Is(err, domain.ErrTaskNotFound):
		writeJSON(w, http.StatusNotFound, errorBody{Code: codeTaskNotFound, Message: "tarea no encontrada"})
	default:
		log.ErrorContext(r.Context(), "error interno", "method", r.Method, "path", r.URL.Path, "error", err)
		writeJSON(w, http.StatusInternalServerError, errorBody{Code: codeInternalError, Message: "error interno"})
	}
}

func writeUnauthorized(w http.ResponseWriter, msg string) {
	w.Header().Set("WWW-Authenticate", "Bearer")
	writeJSON(w, http.StatusUnauthorized, errorBody{Code: codeUnauthorized, Message: msg})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	b, err := json.Marshal(v)
	if err != nil {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"code":"internal_error","message":"error interno"}`))
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(b)
}
