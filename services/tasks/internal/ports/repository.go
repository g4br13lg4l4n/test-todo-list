// Package ports declara las interfaces que el núcleo necesita del exterior.
package ports

import (
	"context"
	"time"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

// TaskRepository persiste las tareas de un usuario. Todas las operaciones se
// acotan a userID; una tarea ajena es indistinguible de una inexistente
// (domain.ErrTaskNotFound).
type TaskRepository interface {
	// List devuelve las tareas del usuario por createdAt descendente.
	List(ctx context.Context, userID string) ([]domain.Task, error)
	// Create persiste la tarea asignándole un id y la devuelve completa.
	Create(ctx context.Context, userID string, task domain.Task) (domain.Task, error)
	// Update lee la tarea, aplica mutate y persiste el resultado de forma
	// atómica. mutate puede ejecutarse más de una vez (reintentos de la
	// transacción) y no debe tener efectos secundarios. Si mutate devuelve
	// error no se escribe nada y el error se propaga tal cual.
	Update(ctx context.Context, userID, id string, mutate func(*domain.Task) error) (domain.Task, error)
	// Delete elimina físicamente la tarea.
	Delete(ctx context.Context, userID, id string) error
}

// Clock abstrae la hora para poder fijarla en las pruebas.
type Clock interface {
	Now() time.Time
}
