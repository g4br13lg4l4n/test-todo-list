package domain

import "errors"

// ErrTaskNotFound indica que la tarea no existe o es de otro usuario; ambos
// casos son indistinguibles a propósito.
var ErrTaskNotFound = errors.New("tarea no encontrada")

// FieldError es una regla incumplida en un campo.
type FieldError struct {
	Field   string
	Message string
}

// ValidationError agrupa las reglas de dominio incumplidas.
type ValidationError struct {
	Fields []FieldError
}

func (e *ValidationError) Error() string { return "datos inválidos" }
