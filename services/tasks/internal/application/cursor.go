package application

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"time"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

// MaxCursorLength es el largo máximo de un cursor (tasks.yaml, parámetro cursor).
const MaxCursorLength = 512

var (
	errInvalidCursor = errors.New("cursor inválido")
	cursorIDPattern  = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
)

// cursorPayload es el contenido del cursor: solo una posición. c son los
// microsegundos Unix de createdAt (la precisión de Firestore) e i el id de la
// tarea. Nunca incluye el usuario.
type cursorPayload struct {
	C int64  `json:"c"`
	I string `json:"i"`
}

// EncodeCursor serializa una posición como cadena opaca base64url sin relleno.
func EncodeCursor(c domain.Cursor) string {
	raw, _ := json.Marshal(cursorPayload{C: c.CreatedAt.UnixMicro(), I: c.ID})
	return base64.RawURLEncoding.EncodeToString(raw)
}

// DecodeCursor valida y decodifica un cursor. Es estricto: solo acepta lo que
// EncodeCursor produce (forma canónica), de modo que un cursor manipulado o
// fabricado a mano se rechaza en lugar de interpretarse. Un cursor bien
// formado pero inventado solo coloca la lectura en otra posición de las tareas
// del propio usuario.
func DecodeCursor(s string) (domain.Cursor, error) {
	if s == "" || len(s) > MaxCursorLength {
		return domain.Cursor{}, errInvalidCursor
	}
	raw, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return domain.Cursor{}, errInvalidCursor
	}
	var p cursorPayload
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&p); err != nil {
		return domain.Cursor{}, errInvalidCursor
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return domain.Cursor{}, errInvalidCursor
	}
	if p.C < 0 || !cursorIDPattern.MatchString(p.I) {
		return domain.Cursor{}, errInvalidCursor
	}
	c := domain.Cursor{CreatedAt: time.UnixMicro(p.C).UTC(), ID: p.I}
	if EncodeCursor(c) != s { // falta c/i (cero), campos duplicados, espacios, etc.
		return domain.Cursor{}, errInvalidCursor
	}
	return c, nil
}
