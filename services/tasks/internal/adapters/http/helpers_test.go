package httpapi_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	httpapi "github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/adapters/http"
	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/application"
	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

const validToken = "good-token"

// stubVerifier acepta solo validToken y lo asocia a userID "user-1".
type stubVerifier struct{}

func (stubVerifier) Verify(_ context.Context, raw string) (string, error) {
	if raw == validToken {
		return "user-1", nil
	}
	return "", errors.New("token inválido")
}

// stubService registra las llamadas y devuelve lo configurado.
type stubService struct {
	gotUser    string
	gotID      string
	gotCreate  application.CreateInput
	gotChanges domain.Changes
	gotList    application.ListInput
	calls      int

	list       []domain.Task
	nextCursor string
	task       domain.Task
	err        error
}

func (s *stubService) List(_ context.Context, userID string, in application.ListInput) (application.ListResult, error) {
	s.calls++
	s.gotUser, s.gotList = userID, in
	return application.ListResult{Items: s.list, NextCursor: s.nextCursor}, s.err
}

func (s *stubService) Create(_ context.Context, userID string, in application.CreateInput) (domain.Task, error) {
	s.calls++
	s.gotUser, s.gotCreate = userID, in
	return s.task, s.err
}

func (s *stubService) Update(_ context.Context, userID, id string, c domain.Changes) (domain.Task, error) {
	s.calls++
	s.gotUser, s.gotID, s.gotChanges = userID, id, c
	return s.task, s.err
}

func (s *stubService) Delete(_ context.Context, userID, id string) error {
	s.calls++
	s.gotUser, s.gotID = userID, id
	return s.err
}

func newServer(t *testing.T, svc *stubService) http.Handler {
	t.Helper()
	return httpapi.NewHandler(svc, stubVerifier{}, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

// do ejecuta una petición autenticada (salvo que auth sea "").
func do(h http.Handler, method, path, body, auth string) *httptest.ResponseRecorder {
	var rdr io.Reader
	if body != "" {
		rdr = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, rdr)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func authed(h http.Handler, method, path, body string) *httptest.ResponseRecorder {
	return do(h, method, path, body, "Bearer "+validToken)
}

var (
	created = time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)
	done    = time.Date(2026, 12, 16, 15, 4, 5, 0, time.UTC)
)

func sampleTask() domain.Task {
	return domain.Task{ID: "7Hq2mXa9PzRtLw3KbN1c", Title: "Comprar leche", Description: "Entera",
		CreatedAt: created, UpdatedAt: created}
}

func completedTask() domain.Task {
	t := sampleTask()
	t.Completed, t.CompletedAt, t.UpdatedAt = true, &done, done
	return t
}

func authedReq(t *testing.T, h http.Handler, path string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.Header.Set("Authorization", "Bearer "+validToken)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

type panicService struct{ stubService }

func (*panicService) List(context.Context, string, application.ListInput) (application.ListResult, error) {
	panic("boom")
}

func newServerWith(t *testing.T, svc httpapi.TaskService) http.Handler {
	t.Helper()
	return httpapi.NewHandler(svc, stubVerifier{}, slog.New(slog.NewTextHandler(io.Discard, nil)))
}
