// Package firestore es el adaptador de salida: el único lugar que conoce el
// SDK de Firestore. Implementa ports.TaskRepository sobre
// users/{uid}/tasks/{taskId}.
package firestore

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"cloud.google.com/go/firestore"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

const (
	usersCollection = "users"
	tasksCollection = "tasks"
)

// Repository guarda las tareas de cada usuario en su propia subcolección.
type Repository struct {
	client *firestore.Client
}

func NewRepository(client *firestore.Client) *Repository {
	return &Repository{client: client}
}

// taskDoc es el documento almacenado. El userId no se guarda: está en la ruta.
// description y completedAt se omiten cuando no hay valor.
type taskDoc struct {
	Title       string     `firestore:"title"`
	Description string     `firestore:"description,omitempty"`
	Completed   bool       `firestore:"completed"`
	CompletedAt *time.Time `firestore:"completedAt,omitempty"`
	CreatedAt   time.Time  `firestore:"createdAt"`
	UpdatedAt   time.Time  `firestore:"updatedAt"`
}

func toDoc(t domain.Task) taskDoc {
	return taskDoc{
		Title: t.Title, Description: t.Description, Completed: t.Completed, CompletedAt: t.CompletedAt,
		CreatedAt: t.CreatedAt, UpdatedAt: t.UpdatedAt,
	}
}

func (d taskDoc) toTask(id string) domain.Task {
	t := domain.Task{
		ID: id, Title: d.Title, Description: d.Description, Completed: d.Completed,
		CreatedAt: d.CreatedAt.UTC(), UpdatedAt: d.UpdatedAt.UTC(),
	}
	if d.CompletedAt != nil {
		at := d.CompletedAt.UTC()
		t.CompletedAt = &at
	}
	return t
}

// validSegment rechaza identificadores que Firestore no admite como id de
// documento o que podrían cambiar la ruta (defensa en profundidad: el sub del
// JWT y el id de la ruta HTTP ya se validan aguas arriba).
func validSegment(s string) bool {
	return s != "" && s != "." && s != ".." && !strings.Contains(s, "/") &&
		!(strings.HasPrefix(s, "__") && strings.HasSuffix(s, "__"))
}

func (r *Repository) tasks(userID string) (*firestore.CollectionRef, error) {
	if !validSegment(userID) {
		return nil, errors.New("userId inválido para Firestore")
	}
	return r.client.Collection(usersCollection).Doc(userID).Collection(tasksCollection), nil
}

// List ordena por createdAt desc con desempate por id de documento desc
// (__name__ desc) y pagina con StartAfter(createdAt, id). Es una consulta de un
// solo campo más __name__ en la misma dirección: la cubre el índice automático
// descendente de createdAt, sin índice compuesto.
func (r *Repository) List(ctx context.Context, userID string, after *domain.Cursor, limit int) ([]domain.Task, error) {
	col, err := r.tasks(userID)
	if err != nil {
		return nil, err
	}
	if limit < 1 {
		return nil, errors.New("limit debe ser >= 1")
	}
	q := col.OrderBy("createdAt", firestore.Desc).OrderBy(firestore.DocumentID, firestore.Desc)
	if after != nil {
		if !validSegment(after.ID) {
			return nil, errors.New("cursor con id inválido para Firestore")
		}
		q = q.StartAfter(after.CreatedAt, after.ID)
	}
	snaps, err := q.Limit(limit).Documents(ctx).GetAll()
	if err != nil {
		return nil, fmt.Errorf("listar tareas: %w", err)
	}
	out := make([]domain.Task, 0, len(snaps))
	for _, s := range snaps {
		var d taskDoc
		if err := s.DataTo(&d); err != nil {
			return nil, fmt.Errorf("leer tarea %s: %w", s.Ref.ID, err)
		}
		out = append(out, d.toTask(s.Ref.ID))
	}
	return out, nil
}

func (r *Repository) Create(ctx context.Context, userID string, task domain.Task) (domain.Task, error) {
	col, err := r.tasks(userID)
	if err != nil {
		return domain.Task{}, err
	}
	ref := col.NewDoc()
	if _, err := ref.Create(ctx, toDoc(task)); err != nil {
		return domain.Task{}, fmt.Errorf("crear tarea: %w", err)
	}
	task.ID = ref.ID
	return task, nil
}

func (r *Repository) Update(ctx context.Context, userID, id string, mutate func(*domain.Task) error) (domain.Task, error) {
	col, err := r.tasks(userID)
	if err != nil {
		return domain.Task{}, err
	}
	if !validSegment(id) {
		return domain.Task{}, domain.ErrTaskNotFound
	}
	ref := col.Doc(id)

	var updated domain.Task
	err = r.client.RunTransaction(ctx, func(_ context.Context, tx *firestore.Transaction) error {
		snap, err := tx.Get(ref)
		if err != nil {
			return err
		}
		var d taskDoc
		if err := snap.DataTo(&d); err != nil {
			return fmt.Errorf("leer tarea %s: %w", id, err)
		}
		task := d.toTask(id)
		if err := mutate(&task); err != nil {
			return err
		}
		updated = task
		return tx.Set(ref, toDoc(task))
	})
	if err != nil {
		if status.Code(err) == codes.NotFound {
			return domain.Task{}, domain.ErrTaskNotFound
		}
		var ve *domain.ValidationError
		if errors.As(err, &ve) {
			return domain.Task{}, err
		}
		return domain.Task{}, fmt.Errorf("actualizar tarea: %w", err)
	}
	return updated, nil
}

func (r *Repository) Delete(ctx context.Context, userID, id string) error {
	col, err := r.tasks(userID)
	if err != nil {
		return err
	}
	if !validSegment(id) {
		return domain.ErrTaskNotFound
	}
	// La precondición Exists distingue "no existía" (404) de un borrado real.
	if _, err := col.Doc(id).Delete(ctx, firestore.Exists); err != nil {
		if status.Code(err) == codes.NotFound {
			return domain.ErrTaskNotFound
		}
		return fmt.Errorf("eliminar tarea: %w", err)
	}
	return nil
}
