// Package domain contiene la entidad Task y sus reglas. No importa nada de
// fuera de la biblioteca estándar.
package domain

import (
	"strings"
	"time"
	"unicode/utf8"
)

const (
	MaxTitleLength       = 200
	MaxDescriptionLength = 2000
)

// Task es una tarea personal. ID lo asigna el repositorio al crearla.
type Task struct {
	ID          string
	Title       string
	Description string // vacío = sin descripción
	Completed   bool
	CompletedAt *time.Time
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

// OptionalText distingue "no enviado" de "enviado" (incluido vaciar).
type OptionalText struct {
	set   bool
	value string
}

// SetText indica que el texto se establece; "" elimina la descripción.
func SetText(v string) OptionalText { return OptionalText{set: true, value: v} }

// Changes son las modificaciones parciales de una tarea; nil/zero = sin cambio.
type Changes struct {
	Title       *string
	Description OptionalText
	Completed   *bool
}

func (c Changes) empty() bool {
	return c.Title == nil && !c.Description.set && c.Completed == nil
}

// NewTask crea una tarea sin completar, validando título y descripción.
//
// Patrón de diseño: Factory Method — única vía para obtener una Task nueva: normaliza
// el título y valida antes de construirla, así no existen tareas inválidas.
func NewTask(title, description string, now time.Time) (Task, error) {
	title = strings.TrimSpace(title)
	if err := validate(title, description, true, true); err != nil {
		return Task{}, err
	}
	return Task{Title: title, Description: description, CreatedAt: now, UpdatedAt: now}, nil
}

// Apply aplica los cambios en una sola operación atómica: si alguna regla se
// incumple la tarea queda intacta. updatedAt solo se refresca si hubo un
// cambio efectivo.
func (t *Task) Apply(c Changes, now time.Time) error {
	if c.empty() {
		return &ValidationError{Fields: []FieldError{{Field: "body", Message: "se requiere al menos un campo"}}}
	}
	next := *t
	if c.Title != nil {
		next.Title = strings.TrimSpace(*c.Title)
	}
	if c.Description.set {
		next.Description = c.Description.value
	}
	if err := validate(next.Title, next.Description, c.Title != nil, c.Description.set); err != nil {
		return err
	}
	if c.Completed != nil && *c.Completed != next.Completed {
		next.Completed = *c.Completed
		if next.Completed {
			at := now
			next.CompletedAt = &at
		} else {
			next.CompletedAt = nil
		}
	}
	if sameContent(*t, next) {
		return nil
	}
	next.UpdatedAt = now
	*t = next
	return nil
}

func sameContent(a, b Task) bool {
	return a.Title == b.Title && a.Description == b.Description && a.Completed == b.Completed
}

func validate(title, description string, checkTitle, checkDescription bool) error {
	var fields []FieldError
	if checkTitle {
		switch n := utf8.RuneCountInString(title); {
		case n == 0:
			fields = append(fields, FieldError{Field: "title", Message: "es obligatorio"})
		case n > MaxTitleLength:
			fields = append(fields, FieldError{Field: "title", Message: "máximo 200 caracteres"})
		}
	}
	if checkDescription && utf8.RuneCountInString(description) > MaxDescriptionLength {
		fields = append(fields, FieldError{Field: "description", Message: "máximo 2000 caracteres"})
	}
	if len(fields) > 0 {
		return &ValidationError{Fields: fields}
	}
	return nil
}
