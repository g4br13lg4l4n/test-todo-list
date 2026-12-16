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
}

func newFakeRepo() *fakeRepo { return &fakeRepo{tasks: map[string]map[string]domain.Task{}} }

func (r *fakeRepo) List(_ context.Context, userID string) ([]domain.Task, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.err != nil {
		return nil, r.err
	}
	out := []domain.Task{}
	for _, t := range r.tasks[userID] {
		out = append(out, t)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out, nil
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
