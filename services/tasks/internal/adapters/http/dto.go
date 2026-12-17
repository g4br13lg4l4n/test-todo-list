package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/application"
	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

const maxBodyBytes = 1 << 20

var taskIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// optional distingue ausente, null y valor, lo que json no permite con tipos
// simples ni con punteros.
type optional[T any] struct {
	present bool
	null    bool
	value   T
}

func (o *optional[T]) UnmarshalJSON(b []byte) error {
	o.present = true
	if bytes.Equal(bytes.TrimSpace(b), []byte("null")) {
		o.null = true
		return nil
	}
	return json.Unmarshal(b, &o.value)
}

type createRequest struct {
	Title       optional[string] `json:"title"`
	Description optional[string] `json:"description"`
}

type updateRequest struct {
	Title       optional[string] `json:"title"`
	Description optional[string] `json:"description"`
	Completed   optional[bool]   `json:"completed"`
}

// decodeBody lee un único objeto JSON, rechazando campos desconocidos (entre
// ellos userId y los de solo lectura), tipos equivocados y datos sobrantes.
func decodeBody(w http.ResponseWriter, r *http.Request, dst any) error {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return badRequest("cuerpo demasiado grande")
		}
		return badRequest("no se pudo leer el cuerpo")
	}
	if !bytes.HasPrefix(bytes.TrimSpace(raw), []byte("{")) {
		return badRequest("el cuerpo debe ser un objeto JSON")
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return badRequest(describeDecodeError(err))
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return badRequest("el cuerpo contiene datos después del objeto JSON")
	}
	return nil
}

func describeDecodeError(err error) string {
	const unknown = "json: unknown field "
	var typeErr *json.UnmarshalTypeError
	switch {
	case strings.HasPrefix(err.Error(), unknown):
		return "campo desconocido: " + strings.Trim(strings.TrimPrefix(err.Error(), unknown), `"`)
	case errors.As(err, &typeErr):
		if typeErr.Field != "" {
			return "tipo inválido en el campo " + typeErr.Field
		}
		return "tipo inválido en un campo"
	default:
		return "JSON inválido"
	}
}

func validTaskID(id string) bool { return taskIDPattern.MatchString(id) }

type taskResponse struct {
	ID          string     `json:"id"`
	Title       string     `json:"title"`
	Description string     `json:"description,omitempty"`
	Completed   bool       `json:"completed"`
	CompletedAt *time.Time `json:"completedAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
	UpdatedAt   time.Time  `json:"updatedAt"`
}

func toResponse(t domain.Task) taskResponse {
	r := taskResponse{
		ID: t.ID, Title: t.Title, Description: t.Description, Completed: t.Completed,
		CreatedAt: t.CreatedAt.UTC(), UpdatedAt: t.UpdatedAt.UTC(),
	}
	if t.CompletedAt != nil {
		at := t.CompletedAt.UTC()
		r.CompletedAt = &at
	}
	return r
}

type taskListResponse struct {
	Items      []taskResponse `json:"items"`
	NextCursor string         `json:"nextCursor,omitempty"`
}

// parseListQuery lee limit y cursor de la query. Ausente = valor por defecto
// (Limit 0 / Cursor vacío); presente pero vacío, repetido o no entero es una
// regla incumplida (422), igual que un limit fuera de rango, que valida el
// caso de uso. Cualquier otro parámetro (p. ej. userId) se ignora: el usuario
// sale solo del JWT.
func parseListQuery(q url.Values) (application.ListInput, error) {
	var in application.ListInput
	if vals, ok := q["limit"]; ok {
		n, err := strconv.Atoi(onlyOne(vals))
		if len(vals) != 1 || err != nil || n < 1 || n > domain.MaxPageLimit {
			return in, fieldViolation("limit", "debe ser un entero entre 1 y 100")
		}
		in.Limit = n
	}
	if vals, ok := q["cursor"]; ok {
		if len(vals) != 1 || vals[0] == "" || len(vals[0]) > application.MaxCursorLength {
			return in, fieldViolation("cursor", "cursor inválido")
		}
		in.Cursor = vals[0]
	}
	return in, nil
}

func onlyOne(vals []string) string {
	if len(vals) == 1 {
		return vals[0]
	}
	return ""
}

func fieldViolation(field, msg string) error {
	return &domain.ValidationError{Fields: []domain.FieldError{{Field: field, Message: msg}}}
}
