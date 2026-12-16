package domain_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

var t0 = time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)

func str(s string) *string { return &s }
func boolean(b bool) *bool { return &b }

func fieldsOf(t *testing.T, err error) map[string]string {
	t.Helper()
	var ve *domain.ValidationError
	require.ErrorAs(t, err, &ve)
	out := map[string]string{}
	for _, f := range ve.Fields {
		out[f.Field] = f.Message
	}
	return out
}

func TestNewTask(t *testing.T) {
	t.Run("recorta el titulo y crea sin completar", func(t *testing.T) {
		task, err := domain.NewTask("  Comprar leche \n", "Entera, 2 litros", t0)
		require.NoError(t, err)
		assert.Equal(t, "Comprar leche", task.Title)
		assert.Equal(t, "Entera, 2 litros", task.Description)
		assert.False(t, task.Completed)
		assert.Nil(t, task.CompletedAt)
		assert.Equal(t, t0, task.CreatedAt)
		assert.Equal(t, t0, task.UpdatedAt)
		assert.Empty(t, task.ID, "el id lo asigna el repositorio")
	})

	t.Run("descripcion vacia equivale a no enviarla", func(t *testing.T) {
		task, err := domain.NewTask("x", "", t0)
		require.NoError(t, err)
		assert.Empty(t, task.Description)
	})

	t.Run("limites del titulo en caracteres", func(t *testing.T) {
		_, err := domain.NewTask(strings.Repeat("ñ", 200), "", t0)
		require.NoError(t, err)

		_, err = domain.NewTask(strings.Repeat("ñ", 201), "", t0)
		assert.Contains(t, fieldsOf(t, err), "title")
	})

	t.Run("el limite se mide tras recortar espacios", func(t *testing.T) {
		_, err := domain.NewTask("  "+strings.Repeat("a", 200)+"  ", "", t0)
		require.NoError(t, err)
	})

	t.Run("titulo vacio o solo espacios", func(t *testing.T) {
		for _, title := range []string{"", "   ", "\t\n"} {
			_, err := domain.NewTask(title, "", t0)
			assert.Equal(t, map[string]string{"title": "es obligatorio"}, fieldsOf(t, err), "titulo %q", title)
		}
	})

	t.Run("limite de la descripcion", func(t *testing.T) {
		_, err := domain.NewTask("x", strings.Repeat("d", 2000), t0)
		require.NoError(t, err)

		_, err = domain.NewTask("x", strings.Repeat("d", 2001), t0)
		assert.Contains(t, fieldsOf(t, err), "description")
	})

	t.Run("acumula los errores de todos los campos", func(t *testing.T) {
		_, err := domain.NewTask("", strings.Repeat("d", 2001), t0)
		got := fieldsOf(t, err)
		assert.Contains(t, got, "title")
		assert.Contains(t, got, "description")
	})
}

func newTask(t *testing.T) domain.Task {
	t.Helper()
	task, err := domain.NewTask("Comprar leche", "Entera", t0)
	require.NoError(t, err)
	task.ID = "abc123"
	return task
}

func TestApply(t *testing.T) {
	t1 := t0.Add(time.Hour)
	t2 := t0.Add(2 * time.Hour)

	t.Run("cuerpo sin cambios es error de validacion", func(t *testing.T) {
		task := newTask(t)
		err := task.Apply(domain.Changes{}, t1)
		assert.Contains(t, fieldsOf(t, err), "body")
		assert.Equal(t, t0, task.UpdatedAt)
	})

	t.Run("edita el titulo recortado y refresca updatedAt", func(t *testing.T) {
		task := newTask(t)
		require.NoError(t, task.Apply(domain.Changes{Title: str("  Comprar pan ")}, t1))
		assert.Equal(t, "Comprar pan", task.Title)
		assert.Equal(t, t1, task.UpdatedAt)
		assert.Equal(t, t0, task.CreatedAt)
	})

	t.Run("titulo invalido no modifica la tarea", func(t *testing.T) {
		task := newTask(t)
		err := task.Apply(domain.Changes{Title: str("   "), Completed: boolean(true)}, t1)
		assert.Contains(t, fieldsOf(t, err), "title")
		assert.Equal(t, "Comprar leche", task.Title)
		assert.False(t, task.Completed)
		assert.Equal(t, t0, task.UpdatedAt)
	})

	t.Run("descripcion: reemplazar, vaciar y eliminar", func(t *testing.T) {
		task := newTask(t)
		require.NoError(t, task.Apply(domain.Changes{Description: domain.SetText("Semidescremada")}, t1))
		assert.Equal(t, "Semidescremada", task.Description)

		require.NoError(t, task.Apply(domain.Changes{Description: domain.SetText("")}, t2))
		assert.Empty(t, task.Description)
	})

	t.Run("descripcion demasiado larga", func(t *testing.T) {
		task := newTask(t)
		err := task.Apply(domain.Changes{Description: domain.SetText(strings.Repeat("d", 2001))}, t1)
		assert.Contains(t, fieldsOf(t, err), "description")
	})

	t.Run("completar fija completedAt", func(t *testing.T) {
		task := newTask(t)
		require.NoError(t, task.Apply(domain.Changes{Completed: boolean(true)}, t1))
		assert.True(t, task.Completed)
		require.NotNil(t, task.CompletedAt)
		assert.Equal(t, t1, *task.CompletedAt)
		assert.Equal(t, t1, task.UpdatedAt)
	})

	t.Run("completar de nuevo es idempotente y conserva completedAt", func(t *testing.T) {
		task := newTask(t)
		require.NoError(t, task.Apply(domain.Changes{Completed: boolean(true)}, t1))
		require.NoError(t, task.Apply(domain.Changes{Completed: boolean(true)}, t2))
		assert.Equal(t, t1, *task.CompletedAt)
		assert.Equal(t, t1, task.UpdatedAt, "sin cambio efectivo no se refresca updatedAt")
	})

	t.Run("descompletar borra completedAt", func(t *testing.T) {
		task := newTask(t)
		require.NoError(t, task.Apply(domain.Changes{Completed: boolean(true)}, t1))
		require.NoError(t, task.Apply(domain.Changes{Completed: boolean(false)}, t2))
		assert.False(t, task.Completed)
		assert.Nil(t, task.CompletedAt)
		assert.Equal(t, t2, task.UpdatedAt)
	})

	t.Run("repetir el valor actual no es un cambio efectivo", func(t *testing.T) {
		task := newTask(t)
		require.NoError(t, task.Apply(domain.Changes{Title: str("Comprar leche"), Description: domain.SetText("Entera")}, t1))
		assert.Equal(t, t0, task.UpdatedAt)
	})
}

func TestErrors(t *testing.T) {
	assert.True(t, errors.Is(domain.ErrTaskNotFound, domain.ErrTaskNotFound))
	var ve *domain.ValidationError
	assert.False(t, errors.As(domain.ErrTaskNotFound, &ve))
}
