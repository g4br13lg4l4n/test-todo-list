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
//
// Patrón de diseño: Service Layer (casos de uso) — única entrada a las reglas de
// negocio: orquesta el dominio y el puerto sin conocer HTTP ni Firestore.
type Service struct {
	repo  ports.TaskRepository
	clock ports.Clock
}

// NewService construye los casos de uso con sus dependencias ya resueltas.
//
// Patrón de diseño: Inyección de dependencias (por constructor) — el repositorio y
// el reloj llegan como interfaces de ports; las pruebas inyectan un fake y una hora fija.
func NewService(repo ports.TaskRepository, clock ports.Clock) *Service {
	return &Service{repo: repo, clock: clock}
}

// now devuelve la hora en UTC con precisión de milisegundo, la que se
// persiste y se devuelve sin pérdida.
func (s *Service) now() time.Time { return s.clock.Now().UTC().Truncate(time.Millisecond) }

func (s *Service) List(ctx context.Context, userID string) ([]domain.Task, error) {
	if userID == "" {
		return nil, ErrUserRequired
	}
	items, err := s.repo.List(ctx, userID)
	if err != nil {
		return nil, err
	}
	if items == nil {
		items = []domain.Task{}
	}
	return items, nil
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
