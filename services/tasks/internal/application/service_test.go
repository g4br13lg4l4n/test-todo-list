package application_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/application"
	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

var start = time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)

func setup() (*application.Service, *fakeRepo) {
	repo := newFakeRepo()
	return application.NewService(repo, &stepClock{t: start}), repo
}

func TestCreate(t *testing.T) {
	ctx := context.Background()

	t.Run("crea la tarea del usuario con id y fechas", func(t *testing.T) {
		svc, _ := setup()
		task, err := svc.Create(ctx, "u1", application.CreateInput{Title: "  Comprar leche ", Description: "Entera"})
		require.NoError(t, err)
		assert.NotEmpty(t, task.ID)
		assert.Equal(t, "Comprar leche", task.Title)
		assert.False(t, task.Completed)
		assert.Equal(t, task.CreatedAt, task.UpdatedAt)
		assert.Equal(t, time.UTC, task.CreatedAt.Location())
	})

	t.Run("titulo invalido devuelve ValidationError y no persiste", func(t *testing.T) {
		svc, repo := setup()
		_, err := svc.Create(ctx, "u1", application.CreateInput{Title: "   "})
		var ve *domain.ValidationError
		require.ErrorAs(t, err, &ve)
		assert.Empty(t, repo.tasks["u1"])
	})

	t.Run("exige userId", func(t *testing.T) {
		svc, _ := setup()
		_, err := svc.Create(ctx, "", application.CreateInput{Title: "x"})
		assert.ErrorIs(t, err, application.ErrUserRequired)
	})

	t.Run("propaga el error del repositorio", func(t *testing.T) {
		svc, repo := setup()
		repo.err = errBoom
		_, err := svc.Create(ctx, "u1", application.CreateInput{Title: "x"})
		assert.ErrorIs(t, err, errBoom)
	})
}

func TestList(t *testing.T) {
	ctx := context.Background()

	t.Run("lista vacia no es error", func(t *testing.T) {
		svc, _ := setup()
		items, err := svc.List(ctx, "u1")
		require.NoError(t, err)
		assert.NotNil(t, items)
		assert.Empty(t, items)
	})

	t.Run("solo tareas del usuario, la mas reciente primero", func(t *testing.T) {
		svc, _ := setup()
		a, _ := svc.Create(ctx, "u1", application.CreateInput{Title: "a"})
		b, _ := svc.Create(ctx, "u1", application.CreateInput{Title: "b"})
		_, _ = svc.Create(ctx, "u2", application.CreateInput{Title: "ajena"})

		items, err := svc.List(ctx, "u1")
		require.NoError(t, err)
		require.Len(t, items, 2)
		assert.Equal(t, b.ID, items[0].ID)
		assert.Equal(t, a.ID, items[1].ID)
	})

	t.Run("exige userId", func(t *testing.T) {
		svc, _ := setup()
		_, err := svc.List(ctx, "")
		assert.ErrorIs(t, err, application.ErrUserRequired)
	})
}

func TestUpdate(t *testing.T) {
	ctx := context.Background()
	yes := true
	no := false
	title := "Nuevo"

	t.Run("edita y alterna completado", func(t *testing.T) {
		svc, _ := setup()
		created, _ := svc.Create(ctx, "u1", application.CreateInput{Title: "a", Description: "d"})

		done, err := svc.Update(ctx, "u1", created.ID, domain.Changes{Completed: &yes})
		require.NoError(t, err)
		assert.True(t, done.Completed)
		require.NotNil(t, done.CompletedAt)
		assert.True(t, done.UpdatedAt.After(created.UpdatedAt))

		undone, err := svc.Update(ctx, "u1", created.ID, domain.Changes{Completed: &no, Title: &title, Description: domain.SetText("")})
		require.NoError(t, err)
		assert.False(t, undone.Completed)
		assert.Nil(t, undone.CompletedAt)
		assert.Equal(t, "Nuevo", undone.Title)
		assert.Empty(t, undone.Description)
	})

	t.Run("cambios vacios o invalidos son ValidationError y no escriben", func(t *testing.T) {
		svc, repo := setup()
		created, _ := svc.Create(ctx, "u1", application.CreateInput{Title: "a"})

		_, err := svc.Update(ctx, "u1", created.ID, domain.Changes{})
		var ve *domain.ValidationError
		require.ErrorAs(t, err, &ve)

		bad := strings.Repeat("x", 201)
		_, err = svc.Update(ctx, "u1", created.ID, domain.Changes{Title: &bad})
		require.ErrorAs(t, err, &ve)
		assert.Equal(t, "a", repo.tasks["u1"][created.ID].Title)
	})

	t.Run("tarea inexistente o de otro usuario es ErrTaskNotFound", func(t *testing.T) {
		svc, _ := setup()
		created, _ := svc.Create(ctx, "u1", application.CreateInput{Title: "a"})

		_, err := svc.Update(ctx, "u1", "nope", domain.Changes{Completed: &yes})
		assert.ErrorIs(t, err, domain.ErrTaskNotFound)
		_, err = svc.Update(ctx, "u2", created.ID, domain.Changes{Completed: &yes})
		assert.ErrorIs(t, err, domain.ErrTaskNotFound)
	})

	t.Run("exige userId", func(t *testing.T) {
		svc, _ := setup()
		_, err := svc.Update(ctx, "", "x", domain.Changes{Completed: &yes})
		assert.ErrorIs(t, err, application.ErrUserRequired)
	})
}

func TestDelete(t *testing.T) {
	ctx := context.Background()

	t.Run("elimina y repetir da ErrTaskNotFound", func(t *testing.T) {
		svc, _ := setup()
		created, _ := svc.Create(ctx, "u1", application.CreateInput{Title: "a"})
		require.NoError(t, svc.Delete(ctx, "u1", created.ID))
		assert.ErrorIs(t, svc.Delete(ctx, "u1", created.ID), domain.ErrTaskNotFound)
	})

	t.Run("no elimina tareas de otro usuario", func(t *testing.T) {
		svc, repo := setup()
		created, _ := svc.Create(ctx, "u1", application.CreateInput{Title: "a"})
		assert.ErrorIs(t, svc.Delete(ctx, "u2", created.ID), domain.ErrTaskNotFound)
		assert.Len(t, repo.tasks["u1"], 1)
	})

	t.Run("exige userId", func(t *testing.T) {
		svc, _ := setup()
		assert.ErrorIs(t, svc.Delete(ctx, "", "x"), application.ErrUserRequired)
	})
}
