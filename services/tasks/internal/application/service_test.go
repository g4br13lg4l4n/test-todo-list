package application_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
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

	t.Run("lista vacia no es error ni lleva cursor", func(t *testing.T) {
		svc, _ := setup()
		page, err := svc.List(ctx, "u1", application.ListInput{})
		require.NoError(t, err)
		assert.NotNil(t, page.Items)
		assert.Empty(t, page.Items)
		assert.Empty(t, page.NextCursor)
	})

	t.Run("solo tareas del usuario, la mas reciente primero", func(t *testing.T) {
		svc, _ := setup()
		a, _ := svc.Create(ctx, "u1", application.CreateInput{Title: "a"})
		b, _ := svc.Create(ctx, "u1", application.CreateInput{Title: "b"})
		_, _ = svc.Create(ctx, "u2", application.CreateInput{Title: "ajena"})

		page, err := svc.List(ctx, "u1", application.ListInput{})
		require.NoError(t, err)
		require.Len(t, page.Items, 2)
		assert.Equal(t, b.ID, page.Items[0].ID)
		assert.Equal(t, a.ID, page.Items[1].ID)
		assert.Empty(t, page.NextCursor, "una sola pagina: sin nextCursor")
	})

	t.Run("exige userId", func(t *testing.T) {
		svc, repo := setup()
		_, err := svc.List(ctx, "", application.ListInput{})
		assert.ErrorIs(t, err, application.ErrUserRequired)
		assert.Zero(t, repo.listCalls)
	})

	t.Run("propaga el error del repositorio", func(t *testing.T) {
		svc, repo := setup()
		repo.err = errBoom
		_, err := svc.List(ctx, "u1", application.ListInput{})
		assert.ErrorIs(t, err, errBoom)
	})
}

// seedN crea n tareas t01..tNN con createdAt creciente (t01 la mas antigua).
func seedN(repo *fakeRepo, user string, n int) []domain.Task {
	var out []domain.Task
	for i := 1; i <= n; i++ {
		task := domain.Task{ID: fmt.Sprintf("t%02d", i), Title: fmt.Sprintf("tarea %d", i),
			CreatedAt: start.Add(time.Duration(i) * time.Minute), UpdatedAt: start}
		repo.seed(user, task)
		out = append(out, task)
	}
	return out
}

func ids(items []domain.Task) []string {
	out := make([]string, 0, len(items))
	for _, t := range items {
		out = append(out, t.ID)
	}
	return out
}

func TestListPagination(t *testing.T) {
	ctx := context.Background()

	t.Run("primera pagina: limit items y nextCursor; pide limit+1 al repositorio", func(t *testing.T) {
		svc, repo := setup()
		seedN(repo, "u1", 5)
		page, err := svc.List(ctx, "u1", application.ListInput{Limit: 2})
		require.NoError(t, err)
		assert.Equal(t, []string{"t05", "t04"}, ids(page.Items))
		assert.NotEmpty(t, page.NextCursor)
		assert.Equal(t, 3, repo.gotLimit)
		assert.Nil(t, repo.gotAfter)
	})

	t.Run("pagina intermedia con el cursor de la anterior", func(t *testing.T) {
		svc, repo := setup()
		seedN(repo, "u1", 5)
		first, err := svc.List(ctx, "u1", application.ListInput{Limit: 2})
		require.NoError(t, err)
		second, err := svc.List(ctx, "u1", application.ListInput{Limit: 2, Cursor: first.NextCursor})
		require.NoError(t, err)
		assert.Equal(t, []string{"t03", "t02"}, ids(second.Items))
		assert.NotEmpty(t, second.NextCursor)
		require.NotNil(t, repo.gotAfter)
		assert.Equal(t, "t04", repo.gotAfter.ID)
		assert.True(t, start.Add(4*time.Minute).Equal(repo.gotAfter.CreatedAt))
	})

	t.Run("ultima pagina sin nextCursor", func(t *testing.T) {
		svc, repo := setup()
		seedN(repo, "u1", 5)
		first, _ := svc.List(ctx, "u1", application.ListInput{Limit: 2})
		second, _ := svc.List(ctx, "u1", application.ListInput{Limit: 2, Cursor: first.NextCursor})
		last, err := svc.List(ctx, "u1", application.ListInput{Limit: 2, Cursor: second.NextCursor})
		require.NoError(t, err)
		assert.Equal(t, []string{"t01"}, ids(last.Items))
		assert.Empty(t, last.NextCursor)
	})

	t.Run("total multiplo del limit: la ultima pagina llena no lleva nextCursor", func(t *testing.T) {
		svc, repo := setup()
		seedN(repo, "u1", 4)
		first, _ := svc.List(ctx, "u1", application.ListInput{Limit: 2})
		require.NotEmpty(t, first.NextCursor)
		second, err := svc.List(ctx, "u1", application.ListInput{Limit: 2, Cursor: first.NextCursor})
		require.NoError(t, err)
		assert.Equal(t, []string{"t02", "t01"}, ids(second.Items))
		assert.Empty(t, second.NextCursor)
	})

	t.Run("recorrer todas las paginas no pierde ni repite tareas", func(t *testing.T) {
		svc, repo := setup()
		seedN(repo, "u1", 23)
		var got []string
		cursor := ""
		for pages := 0; pages < 20; pages++ {
			page, err := svc.List(ctx, "u1", application.ListInput{Limit: 5, Cursor: cursor})
			require.NoError(t, err)
			got = append(got, ids(page.Items)...)
			if page.NextCursor == "" {
				break
			}
			cursor = page.NextCursor
		}
		require.Len(t, got, 23)
		assert.Equal(t, "t23", got[0])
		assert.Equal(t, "t01", got[22])
		assert.Len(t, uniq(got), 23)
	})

	t.Run("createdAt iguales se desempatan por id sin perder tareas", func(t *testing.T) {
		svc, repo := setup()
		for _, id := range []string{"a", "b", "c", "d", "e"} {
			repo.seed("u1", domain.Task{ID: id, Title: id, CreatedAt: start, UpdatedAt: start})
		}
		var got []string
		cursor := ""
		for pages := 0; pages < 10; pages++ {
			page, err := svc.List(ctx, "u1", application.ListInput{Limit: 2, Cursor: cursor})
			require.NoError(t, err)
			got = append(got, ids(page.Items)...)
			if page.NextCursor == "" {
				break
			}
			cursor = page.NextCursor
		}
		assert.Equal(t, []string{"e", "d", "c", "b", "a"}, got)
	})

	t.Run("sin limit usa el valor por defecto (20)", func(t *testing.T) {
		svc, repo := setup()
		seedN(repo, "u1", 25)
		page, err := svc.List(ctx, "u1", application.ListInput{})
		require.NoError(t, err)
		assert.Len(t, page.Items, domain.DefaultPageLimit)
		assert.Equal(t, 20, domain.DefaultPageLimit)
		assert.NotEmpty(t, page.NextCursor)
		assert.Equal(t, 21, repo.gotLimit)
	})

	t.Run("limites del limit", func(t *testing.T) {
		svc, repo := setup()
		seedN(repo, "u1", 3)
		for _, ok := range []int{1, 100} {
			_, err := svc.List(ctx, "u1", application.ListInput{Limit: ok})
			assert.NoError(t, err, "limit %d", ok)
		}
		calls := repo.listCalls
		for _, bad := range []int{-1, 101, 1000} {
			_, err := svc.List(ctx, "u1", application.ListInput{Limit: bad})
			assertFieldError(t, err, "limit")
		}
		assert.Equal(t, calls, repo.listCalls, "un limit invalido no llega al repositorio")
	})

	t.Run("el cursor no lleva userId y no da acceso a datos ajenos", func(t *testing.T) {
		svc, repo := setup()
		seedN(repo, "alice", 5)
		repo.seed("bob", domain.Task{ID: "b01", Title: "de bob", CreatedAt: start.Add(-time.Hour), UpdatedAt: start})
		first, err := svc.List(ctx, "alice", application.ListInput{Limit: 2})
		require.NoError(t, err)

		raw, err := base64.RawURLEncoding.DecodeString(first.NextCursor)
		require.NoError(t, err)
		var fields map[string]any
		require.NoError(t, json.Unmarshal(raw, &fields))
		assert.Len(t, fields, 2, "solo posicion: createdAt e id")
		assert.NotContains(t, string(raw), "alice")

		// Bob usa el cursor de Alice: solo ve lo suyo.
		page, err := svc.List(ctx, "bob", application.ListInput{Limit: 10, Cursor: first.NextCursor})
		require.NoError(t, err)
		for _, task := range page.Items {
			assert.Equal(t, "b01", task.ID)
		}
	})
}

func uniq(in []string) map[string]bool {
	out := map[string]bool{}
	for _, s := range in {
		out[s] = true
	}
	return out
}

func assertFieldError(t *testing.T, err error, field string) {
	t.Helper()
	var ve *domain.ValidationError
	require.ErrorAs(t, err, &ve)
	require.Len(t, ve.Fields, 1)
	assert.Equal(t, field, ve.Fields[0].Field)
}

func TestListRejectsInvalidCursors(t *testing.T) {
	ctx := context.Background()
	enc := base64.RawURLEncoding.EncodeToString
	good := application.EncodeCursor(domain.Cursor{CreatedAt: start, ID: "t01"})

	cases := map[string]string{
		"no es base64url":            "!!!no-base64!!!",
		"base64 estandar con +/":     "ab+/cd==",
		"con relleno =":              good + "=",
		"no es JSON":                 enc([]byte("hola")),
		"JSON no objeto":             enc([]byte("[1,2]")),
		"campo extra userId":         enc([]byte(`{"c":1797359400000000,"i":"t01","userId":"alice"}`)),
		"falta id":                   enc([]byte(`{"c":1797359400000000}`)),
		"falta createdAt":            enc([]byte(`{"i":"t01"}`)),
		"id con caracteres ilegales": enc([]byte(`{"c":1797359400000000,"i":"../x"}`)),
		"id vacio":                   enc([]byte(`{"c":1797359400000000,"i":""}`)),
		"id demasiado largo":         enc([]byte(`{"c":1797359400000000,"i":"` + strings.Repeat("a", 65) + `"}`)),
		"createdAt negativo":         enc([]byte(`{"c":-5,"i":"t01"}`)),
		"createdAt de tipo texto":    enc([]byte(`{"c":"ayer","i":"t01"}`)),
		"datos tras el objeto":       enc([]byte(`{"c":1797359400000000,"i":"t01"}{}`)),
		"mas de 512 caracteres":      strings.Repeat("A", 513),
		"cursor solo espacios":       "   ",
	}
	for name, cursor := range cases {
		t.Run(name, func(t *testing.T) {
			svc, repo := setup()
			seedN(repo, "u1", 3)
			_, err := svc.List(ctx, "u1", application.ListInput{Cursor: cursor})
			assertFieldError(t, err, "cursor")
			assert.Zero(t, repo.listCalls, "un cursor invalido no llega al repositorio")
		})
	}

	t.Run("un cursor valido hace ida y vuelta", func(t *testing.T) {
		in := domain.Cursor{CreatedAt: start.Add(1500 * time.Microsecond), ID: "Zk40sD8vQe1YtN6uOa2f"}
		out, err := application.DecodeCursor(application.EncodeCursor(in))
		require.NoError(t, err)
		assert.True(t, in.CreatedAt.Equal(out.CreatedAt))
		assert.Equal(t, in.ID, out.ID)
	})

	t.Run("el ejemplo del contrato es un cursor valido", func(t *testing.T) {
		c, err := application.DecodeCursor("eyJjIjoxNzk3MzU5NDAwMDAwMDAwLCJpIjoiWms0MHNEOHZRZTFZdE42dU9hMmYifQ")
		require.NoError(t, err)
		assert.Equal(t, "Zk40sD8vQe1YtN6uOa2f", c.ID)
		assert.True(t, time.Date(2026, 12, 15, 18, 30, 0, 0, time.UTC).Equal(c.CreatedAt))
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
