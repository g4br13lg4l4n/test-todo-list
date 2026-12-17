// Package httpapi es el adaptador de entrada HTTP: valida la petición contra
// tasks.yaml, llama a los casos de uso con el userId del JWT verificado y
// traduce los errores al esquema Error del contrato.
package httpapi

import (
	"context"
	"log/slog"
	"net/http"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/application"
	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

// TaskService son los casos de uso que necesita el adaptador (los cumple
// *application.Service).
type TaskService interface {
	List(ctx context.Context, userID string, in application.ListInput) (application.ListResult, error)
	Create(ctx context.Context, userID string, in application.CreateInput) (domain.Task, error)
	Update(ctx context.Context, userID, id string, changes domain.Changes) (domain.Task, error)
	Delete(ctx context.Context, userID, id string) error
}

type api struct {
	svc TaskService
	log *slog.Logger
}

// NewHandler monta las rutas del contrato detrás de la autenticación JWT. El
// resto de rutas y métodos responden con el esquema Error.
func NewHandler(svc TaskService, verifier TokenVerifier, log *slog.Logger) http.Handler {
	a := &api{svc: svc, log: log}
	mux := http.NewServeMux()
	mux.HandleFunc("/tasks", a.tasks)
	mux.HandleFunc("/tasks/{id}", a.task)
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusNotFound, errorBody{Code: codeInvalidRequest, Message: "ruta no encontrada"})
	})
	return recoverer(log, secureHeaders(authenticate(verifier, mux)))
}

func (a *api) tasks(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		a.list(w, r)
	case http.MethodPost:
		a.create(w, r)
	default:
		methodNotAllowed(w, "GET, POST")
	}
}

func (a *api) task(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodPatch:
		a.update(w, r)
	case http.MethodDelete:
		a.delete(w, r)
	default:
		methodNotAllowed(w, "PATCH, DELETE")
	}
}

func (a *api) list(w http.ResponseWriter, r *http.Request) {
	in, err := parseListQuery(r.URL.Query())
	if err != nil {
		writeError(w, a.log, r, err)
		return
	}
	page, err := a.svc.List(r.Context(), userID(r.Context()), in)
	if err != nil {
		writeError(w, a.log, r, err)
		return
	}
	out := taskListResponse{Items: make([]taskResponse, 0, len(page.Items)), NextCursor: page.NextCursor}
	for _, t := range page.Items {
		out.Items = append(out.Items, toResponse(t))
	}
	writeJSON(w, http.StatusOK, out)
}

func (a *api) create(w http.ResponseWriter, r *http.Request) {
	var req createRequest
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, a.log, r, err)
		return
	}
	if req.Title.null || req.Description.null {
		writeError(w, a.log, r, badRequest("title y description deben ser texto"))
		return
	}
	task, err := a.svc.Create(r.Context(), userID(r.Context()), application.CreateInput{
		Title: req.Title.value, Description: req.Description.value,
	})
	if err != nil {
		writeError(w, a.log, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, toResponse(task))
}

func (a *api) update(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !validTaskID(id) {
		writeError(w, a.log, r, badRequest("id con formato inválido"))
		return
	}
	var req updateRequest
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, a.log, r, err)
		return
	}
	if req.Title.null || req.Completed.null {
		writeError(w, a.log, r, badRequest("title y completed no admiten null"))
		return
	}
	var changes domain.Changes
	if req.Title.present {
		changes.Title = &req.Title.value
	}
	if req.Description.present {
		// null y "" eliminan la descripción.
		changes.Description = domain.SetText(req.Description.value)
	}
	if req.Completed.present {
		changes.Completed = &req.Completed.value
	}
	task, err := a.svc.Update(r.Context(), userID(r.Context()), id, changes)
	if err != nil {
		writeError(w, a.log, r, err)
		return
	}
	writeJSON(w, http.StatusOK, toResponse(task))
}

func (a *api) delete(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !validTaskID(id) {
		writeError(w, a.log, r, badRequest("id con formato inválido"))
		return
	}
	if err := a.svc.Delete(r.Context(), userID(r.Context()), id); err != nil {
		writeError(w, a.log, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func methodNotAllowed(w http.ResponseWriter, allow string) {
	w.Header().Set("Allow", allow)
	writeJSON(w, http.StatusMethodNotAllowed, errorBody{Code: codeInvalidRequest, Message: "método no permitido"})
}
