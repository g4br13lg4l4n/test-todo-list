// Package application contiene los casos de uso. Todos reciben el userId
// explícito (ya verificado por la capa de entrada) y dependen solo de ports.
package application

import (
	"context"
	"errors"
	"time"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/ports"
)

// ErrUserRequired indica un userId vacío: es un error de programación de la
// capa de entrada, que debe haberlo tomado de un JWT verificado.
var ErrUserRequired = errors.New("userId requerido")

// CreateInput son los datos de entrada de Create.
type CreateInput struct {
	Title       string
	Description string
}

// Service agrupa los casos de uso de tareas.
type Service struct {
	repo  ports.TaskRepository
	clock ports.Clock
}

func NewService(repo ports.TaskRepository, clock ports.Clock) *Service {
	return &Service{repo: repo, clock: clock}
}

// now devuelve la hora en UTC con precisión de milisegundo, la que se
// persiste y se devuelve sin pérdida.
func (s *Service) now() time.Time { return s.clock.Now().UTC().Truncate(time.Millisecond) }

// ListInput son los parámetros de List. Limit 0 significa "sin indicar" y usa
// domain.DefaultPageLimit; Cursor vacío pide la primera página.
type ListInput struct {
	Limit  int
	Cursor string
}

// ListResult es una página: NextCursor va vacío cuando no hay más páginas.
type ListResult struct {
	Items      []domain.Task
	NextCursor string
}

func fieldError(field, msg string) error {
	return &domain.ValidationError{Fields: []domain.FieldError{{Field: field, Message: msg}}}
}

// List devuelve una página de las tareas del usuario. Pide una tarea de más al
// repositorio solo para saber si existe una página siguiente.
func (s *Service) List(ctx context.Context, userID string, in ListInput) (ListResult, error) {
	if userID == "" {
		return ListResult{}, ErrUserRequired
	}
	limit := in.Limit
	if limit == 0 {
		limit = domain.DefaultPageLimit
	}
	if limit < 1 || limit > domain.MaxPageLimit {
		return ListResult{}, fieldError("limit", "debe ser un entero entre 1 y 100")
	}
	var after *domain.Cursor
	if in.Cursor != "" {
		c, err := DecodeCursor(in.Cursor)
		if err != nil {
			return ListResult{}, fieldError("cursor", "cursor inválido")
		}
		after = &c
	}

	items, err := s.repo.List(ctx, userID, after, limit+1)
	if err != nil {
		return ListResult{}, err
	}
	if items == nil {
		items = []domain.Task{}
	}
	res := ListResult{Items: items}
	if len(items) > limit {
		res.Items = items[:limit]
		last := res.Items[limit-1]
		res.NextCursor = EncodeCursor(domain.Cursor{CreatedAt: last.CreatedAt, ID: last.ID})
	}
	return res, nil
}

func (s *Service) Create(ctx context.Context, userID string, in CreateInput) (domain.Task, error) {
	if userID == "" {
		return domain.Task{}, ErrUserRequired
	}
	task, err := domain.NewTask(in.Title, in.Description, s.now())
	if err != nil {
		return domain.Task{}, err
	}
	return s.repo.Create(ctx, userID, task)
}

func (s *Service) Update(ctx context.Context, userID, id string, changes domain.Changes) (domain.Task, error) {
	if userID == "" {
		return domain.Task{}, ErrUserRequired
	}
	// La hora se fija una vez: la mutación puede reintentarse dentro de la
	// transacción del repositorio y debe dar el mismo resultado.
	now := s.now()
	return s.repo.Update(ctx, userID, id, func(t *domain.Task) error {
		return t.Apply(changes, now)
	})
}

func (s *Service) Delete(ctx context.Context, userID, id string) error {
	if userID == "" {
		return ErrUserRequired
	}
	return s.repo.Delete(ctx, userID, id)
}
