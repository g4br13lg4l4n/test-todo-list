package application_test

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"sync"
	"time"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

// fakeRepo implementa ports.TaskRepository en memoria.
type fakeRepo struct {
	mu    sync.Mutex
	next  int
	tasks map[string]map[string]domain.Task // userID -> id -> task
	err   error                             // si no es nil, toda operación falla con él

	listCalls int
	gotLimit  int
	gotAfter  *domain.Cursor
}

func newFakeRepo() *fakeRepo { return &fakeRepo{tasks: map[string]map[string]domain.Task{}} }

// List respeta el contrato del puerto: orden createdAt desc con desempate por id
// desc, solo posiciones estrictamente posteriores a after y como mucho limit.
func (r *fakeRepo) List(_ context.Context, userID string, after *domain.Cursor, limit int) ([]domain.Task, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.listCalls++
	r.gotLimit, r.gotAfter = limit, after
	if r.err != nil {
		return nil, r.err
	}
	all := []domain.Task{}
	for _, t := range r.tasks[userID] {
		all = append(all, t)
	}
	sort.Slice(all, func(i, j int) bool {
		if !all[i].CreatedAt.Equal(all[j].CreatedAt) {
			return all[i].CreatedAt.After(all[j].CreatedAt)
		}
		return all[i].ID > all[j].ID
	})
	out := []domain.Task{}
	for _, t := range all {
		if after != nil && !(t.CreatedAt.Before(after.CreatedAt) || (t.CreatedAt.Equal(after.CreatedAt) && t.ID < after.ID)) {
			continue
		}
		if len(out) == limit {
			break
		}
		out = append(out, t)
	}
	return out, nil
}

// seed inserta tareas con id y createdAt fijos.
func (r *fakeRepo) seed(userID string, tasks ...domain.Task) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.tasks[userID] == nil {
		r.tasks[userID] = map[string]domain.Task{}
	}
	for _, t := range tasks {
		r.tasks[userID][t.ID] = t
	}
}

func (r *fakeRepo) Create(_ context.Context, userID string, t domain.Task) (domain.Task, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.err != nil {
		return domain.Task{}, r.err
	}
	r.next++
	t.ID = fmt.Sprintf("t%d", r.next)
	if r.tasks[userID] == nil {
		r.tasks[userID] = map[string]domain.Task{}
	}
	r.tasks[userID][t.ID] = t
	return t, nil
}

func (r *fakeRepo) Update(_ context.Context, userID, id string, mutate func(*domain.Task) error) (domain.Task, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.err != nil {
		return domain.Task{}, r.err
	}
	t, ok := r.tasks[userID][id]
	if !ok {
		return domain.Task{}, domain.ErrTaskNotFound
	}
	if err := mutate(&t); err != nil {
		return domain.Task{}, err
	}
	r.tasks[userID][id] = t
	return t, nil
}

func (r *fakeRepo) Delete(_ context.Context, userID, id string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.err != nil {
		return r.err
	}
	if _, ok := r.tasks[userID][id]; !ok {
		return domain.ErrTaskNotFound
	}
	delete(r.tasks[userID], id)
	return nil
}

var errBoom = errors.New("boom")

// stepClock avanza un minuto en cada lectura.
type stepClock struct{ t time.Time }

func (c *stepClock) Now() time.Time {
	c.t = c.t.Add(time.Minute)
	return c.t
}
