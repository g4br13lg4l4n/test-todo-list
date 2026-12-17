package firestore_test

// Pruebas de integración contra el Firestore Emulator. Nunca contra un
// proyecto GCP real: sin FIRESTORE_EMULATOR_HOST se omiten con un aviso, y el
// proyecto es siempre "demo-todo-list". Cómo levantar el emulador:
// services/tasks/README.md.

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	gcfirestore "cloud.google.com/go/firestore"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	fsadapter "github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/adapters/firestore"
	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

const testProject = "demo-todo-list"

var uidSeq struct {
	sync.Mutex
	n int
}

// uniqueUser aísla cada test sin necesidad de limpiar el emulador.
func uniqueUser(t *testing.T) string {
	t.Helper()
	uidSeq.Lock()
	defer uidSeq.Unlock()
	uidSeq.n++
	return fmt.Sprintf("test-%d-%d", time.Now().UnixNano(), uidSeq.n)
}

func setup(t *testing.T) (*fsadapter.Repository, *gcfirestore.Client) {
	t.Helper()
	if os.Getenv("FIRESTORE_EMULATOR_HOST") == "" {
		t.Skip("FIRESTORE_EMULATOR_HOST no está definido: se omiten las pruebas del adaptador Firestore " +
			"(levanta el emulador, ver services/tasks/README.md)")
	}
	client, err := gcfirestore.NewClient(context.Background(), testProject)
	require.NoError(t, err)
	t.Cleanup(func() { _ = client.Close() })
	return fsadapter.NewRepository(client), client
}

var base = time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)

func newTask(t *testing.T, title string, createdAt time.Time) domain.Task {
	t.Helper()
	task, err := domain.NewTask(title, "", createdAt)
	require.NoError(t, err)
	return task
}

func TestCreateAndList(t *testing.T) {
	repo, _ := setup(t)
	ctx := context.Background()
	uid := uniqueUser(t)

	task, err := domain.NewTask("Comprar leche", "Entera", base)
	require.NoError(t, err)
	created, err := repo.Create(ctx, uid, task)
	require.NoError(t, err)
	assert.Regexp(t, `^[A-Za-z0-9_-]{1,64}$`, created.ID)

	items, err := repo.List(ctx, uid, nil, 100)
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.Equal(t, created.ID, items[0].ID)
	assert.Equal(t, "Comprar leche", items[0].Title)
	assert.Equal(t, "Entera", items[0].Description)
	assert.False(t, items[0].Completed)
	assert.Nil(t, items[0].CompletedAt)
	assert.True(t, base.Equal(items[0].CreatedAt))
	assert.True(t, base.Equal(items[0].UpdatedAt))
}

func TestListIsEmptyAndOrderedByCreatedAtDesc(t *testing.T) {
	repo, _ := setup(t)
	ctx := context.Background()
	uid := uniqueUser(t)

	empty, err := repo.List(ctx, uid, nil, 100)
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	for _, title := range []string{"primera", "tercera", "segunda"} {
		// createdAt desordenado respecto del orden de inserción.
		at := base.Add(map[string]time.Duration{"primera": 0, "segunda": time.Hour, "tercera": 2 * time.Hour}[title])
		_, err := repo.Create(ctx, uid, newTask(t, title, at))
		require.NoError(t, err)
	}
	items, err := repo.List(ctx, uid, nil, 100)
	require.NoError(t, err)
	var titles []string
	for _, it := range items {
		titles = append(titles, it.Title)
	}
	assert.Equal(t, []string{"tercera", "segunda", "primera"}, titles)
}

// seedDoc escribe una tarea con id fijo, para controlar el desempate por id.
func seedDoc(t *testing.T, client *gcfirestore.Client, uid, id string, createdAt time.Time) {
	t.Helper()
	_, err := client.Collection("users").Doc(uid).Collection("tasks").Doc(id).Set(context.Background(), map[string]any{
		"title": id, "completed": false, "createdAt": createdAt, "updatedAt": createdAt,
	})
	require.NoError(t, err)
}

func idsOf(items []domain.Task) []string {
	out := []string{}
	for _, it := range items {
		out = append(out, it.ID)
	}
	return out
}

func cursorOf(task domain.Task) *domain.Cursor {
	return &domain.Cursor{CreatedAt: task.CreatedAt, ID: task.ID}
}

func TestListPaginatesWithCursor(t *testing.T) {
	repo, client := setup(t)
	ctx := context.Background()
	uid := uniqueUser(t)
	for i := 1; i <= 5; i++ {
		seedDoc(t, client, uid, fmt.Sprintf("t%d", i), base.Add(time.Duration(i)*time.Minute))
	}

	first, err := repo.List(ctx, uid, nil, 2)
	require.NoError(t, err)
	assert.Equal(t, []string{"t5", "t4"}, idsOf(first), "limit acota la página")

	second, err := repo.List(ctx, uid, cursorOf(first[len(first)-1]), 2)
	require.NoError(t, err)
	assert.Equal(t, []string{"t3", "t2"}, idsOf(second))

	third, err := repo.List(ctx, uid, cursorOf(second[len(second)-1]), 2)
	require.NoError(t, err)
	assert.Equal(t, []string{"t1"}, idsOf(third))

	end, err := repo.List(ctx, uid, cursorOf(third[0]), 2)
	require.NoError(t, err)
	assert.NotNil(t, end)
	assert.Empty(t, end, "tras la última posición no queda nada")
}

func TestListCursorBreaksTiesById(t *testing.T) {
	repo, client := setup(t)
	ctx := context.Background()
	uid := uniqueUser(t)
	for _, id := range []string{"a", "b", "c", "d", "e"} {
		seedDoc(t, client, uid, id, base) // mismo createdAt
	}

	var got []string
	var after *domain.Cursor
	for pages := 0; pages < 10; pages++ {
		page, err := repo.List(ctx, uid, after, 2)
		require.NoError(t, err)
		if len(page) == 0 {
			break
		}
		got = append(got, idsOf(page)...)
		after = cursorOf(page[len(page)-1])
	}
	assert.Equal(t, []string{"e", "d", "c", "b", "a"}, got, "sin pérdidas ni repeticiones con createdAt iguales")
}

func TestListCursorIsScopedToTheUser(t *testing.T) {
	repo, client := setup(t)
	ctx := context.Background()
	alice, bob := uniqueUser(t), uniqueUser(t)
	for i := 1; i <= 3; i++ {
		seedDoc(t, client, alice, fmt.Sprintf("a%d", i), base.Add(time.Duration(i)*time.Minute))
	}
	seedDoc(t, client, bob, "b1", base)

	page, err := repo.List(ctx, bob, &domain.Cursor{CreatedAt: base.Add(time.Hour), ID: "a3"}, 10)
	require.NoError(t, err)
	assert.Equal(t, []string{"b1"}, idsOf(page), "un cursor de otro usuario solo posiciona dentro de las tareas propias")
}

func TestListRejectsInvalidLimit(t *testing.T) {
	repo, _ := setup(t)
	_, err := repo.List(context.Background(), uniqueUser(t), nil, 0)
	assert.Error(t, err)
}

func TestStorageLayout(t *testing.T) {
	repo, client := setup(t)
	ctx := context.Background()
	uid := uniqueUser(t)

	created, err := repo.Create(ctx, uid, newTask(t, "Sin descripción", base))
	require.NoError(t, err)

	snap, err := client.Collection("users").Doc(uid).Collection("tasks").Doc(created.ID).Get(ctx)
	require.NoError(t, err, "debe vivir en users/{uid}/tasks/{taskId}")
	data := snap.Data()
	assert.Equal(t, "Sin descripción", data["title"])
	assert.Equal(t, false, data["completed"])
	assert.Contains(t, data, "createdAt")
	assert.Contains(t, data, "updatedAt")
	assert.NotContains(t, data, "description", "sin descripción no se guarda el campo")
	assert.NotContains(t, data, "completedAt", "sin completar no se guarda completedAt")
	assert.NotContains(t, data, "userId", "el uid está en la ruta, no en el documento")
}

func TestUsersAreIsolated(t *testing.T) {
	repo, _ := setup(t)
	ctx := context.Background()
	owner, other := uniqueUser(t), uniqueUser(t)

	created, err := repo.Create(ctx, owner, newTask(t, "mía", base))
	require.NoError(t, err)

	items, err := repo.List(ctx, other, nil, 100)
	require.NoError(t, err)
	assert.Empty(t, items)

	_, err = repo.Update(ctx, other, created.ID, func(tk *domain.Task) error { tk.Title = "robada"; return nil })
	assert.ErrorIs(t, err, domain.ErrTaskNotFound)
	assert.ErrorIs(t, repo.Delete(ctx, other, created.ID), domain.ErrTaskNotFound)

	items, err = repo.List(ctx, owner, nil, 100)
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.Equal(t, "mía", items[0].Title)
}

func TestUpdate(t *testing.T) {
	repo, _ := setup(t)
	ctx := context.Background()
	uid := uniqueUser(t)
	created, err := repo.Create(ctx, uid, newTask(t, "a", base))
	require.NoError(t, err)

	t.Run("completar persiste completedAt y descompletar lo borra", func(t *testing.T) {
		at := base.Add(time.Hour)
		yes, no := true, false
		got, err := repo.Update(ctx, uid, created.ID, func(tk *domain.Task) error {
			return tk.Apply(domain.Changes{Completed: &yes, Description: domain.SetText("nota")}, at)
		})
		require.NoError(t, err)
		assert.True(t, got.Completed)
		require.NotNil(t, got.CompletedAt)
		assert.True(t, at.Equal(*got.CompletedAt))

		items, err := repo.List(ctx, uid, nil, 100)
		require.NoError(t, err)
		require.Len(t, items, 1)
		assert.Equal(t, "nota", items[0].Description)
		require.NotNil(t, items[0].CompletedAt)
		assert.True(t, at.Equal(*items[0].CompletedAt))

		_, err = repo.Update(ctx, uid, created.ID, func(tk *domain.Task) error {
			return tk.Apply(domain.Changes{Completed: &no, Description: domain.SetText("")}, at.Add(time.Hour))
		})
		require.NoError(t, err)
		items, err = repo.List(ctx, uid, nil, 100)
		require.NoError(t, err)
		assert.Nil(t, items[0].CompletedAt)
		assert.False(t, items[0].Completed)
		assert.Empty(t, items[0].Description, "description vacía se elimina")
	})

	t.Run("un error de la mutación no escribe y se propaga", func(t *testing.T) {
		before, err := repo.List(ctx, uid, nil, 100)
		require.NoError(t, err)

		bad := "   "
		_, err = repo.Update(ctx, uid, created.ID, func(tk *domain.Task) error {
			return tk.Apply(domain.Changes{Title: &bad}, base.Add(5*time.Hour))
		})
		var ve *domain.ValidationError
		require.ErrorAs(t, err, &ve)

		sentinel := errors.New("sentinel")
		_, err = repo.Update(ctx, uid, created.ID, func(tk *domain.Task) error { tk.Title = "cambiado"; return sentinel })
		assert.ErrorIs(t, err, sentinel)

		after, err := repo.List(ctx, uid, nil, 100)
		require.NoError(t, err)
		assert.Equal(t, before, after)
	})

	t.Run("tarea inexistente", func(t *testing.T) {
		_, err := repo.Update(ctx, uid, "noexiste", func(*domain.Task) error { return nil })
		assert.ErrorIs(t, err, domain.ErrTaskNotFound)
	})
}

func TestDelete(t *testing.T) {
	repo, client := setup(t)
	ctx := context.Background()
	uid := uniqueUser(t)
	created, err := repo.Create(ctx, uid, newTask(t, "a", base))
	require.NoError(t, err)

	require.NoError(t, repo.Delete(ctx, uid, created.ID))

	snap, err := client.Collection("users").Doc(uid).Collection("tasks").Doc(created.ID).Get(ctx)
	assert.Equal(t, codes.NotFound, status.Code(err), "el borrado es físico")
	assert.False(t, snap != nil && snap.Exists())

	assert.ErrorIs(t, repo.Delete(ctx, uid, created.ID), domain.ErrTaskNotFound, "repetirlo es 404")
	assert.ErrorIs(t, repo.Delete(ctx, uid, "noexiste"), domain.ErrTaskNotFound)
}

func TestUnsafeIdentifiersAreRejected(t *testing.T) {
	repo, _ := setup(t)
	ctx := context.Background()

	for _, uid := range []string{"", "a/b", "..", "__x__"} {
		_, err := repo.List(ctx, uid, nil, 100)
		assert.Error(t, err, "uid %q", uid)
		_, err = repo.Create(ctx, uid, newTask(t, "x", base))
		assert.Error(t, err, "uid %q", uid)
	}
	uid := uniqueUser(t)
	for _, id := range []string{"", "a/b", ".."} {
		assert.ErrorIs(t, repo.Delete(ctx, uid, id), domain.ErrTaskNotFound, "id %q", id)
		_, err := repo.Update(ctx, uid, id, func(*domain.Task) error { return nil })
		assert.ErrorIs(t, err, domain.ErrTaskNotFound, "id %q", id)
	}
}
