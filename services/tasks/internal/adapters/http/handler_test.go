package httpapi_test

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/application"
	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

type errBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Details []struct {
		Field   string `json:"field"`
		Message string `json:"message"`
	} `json:"details"`
}

func decodeErr(t *testing.T, body []byte) errBody {
	t.Helper()
	var e errBody
	require.NoError(t, json.Unmarshal(body, &e))
	return e
}

func TestListTasks(t *testing.T) {
	t.Run("devuelve items con el formato del contrato", func(t *testing.T) {
		svc := &stubService{list: []domain.Task{completedTask(), {
			ID: "Zk40sD8vQe1YtN6uOa2f", Title: "Pagar la luz", CreatedAt: created, UpdatedAt: created,
		}}}
		rec := authed(newServer(t, svc), http.MethodGet, "/tasks", "")

		require.Equal(t, http.StatusOK, rec.Code)
		assert.Equal(t, "application/json; charset=utf-8", rec.Header().Get("Content-Type"))
		assert.JSONEq(t, `{"items":[
			{"id":"7Hq2mXa9PzRtLw3KbN1c","title":"Comprar leche","description":"Entera","completed":true,
			 "completedAt":"2026-12-16T15:04:05Z","createdAt":"2026-12-16T09:00:00Z","updatedAt":"2026-12-16T15:04:05Z"},
			{"id":"Zk40sD8vQe1YtN6uOa2f","title":"Pagar la luz","completed":false,
			 "createdAt":"2026-12-16T09:00:00Z","updatedAt":"2026-12-16T09:00:00Z"}]}`, rec.Body.String())
		assert.Equal(t, "user-1", svc.gotUser)
	})

	t.Run("lista vacia es 200 con items []", func(t *testing.T) {
		rec := authed(newServer(t, &stubService{}), http.MethodGet, "/tasks", "")
		require.Equal(t, http.StatusOK, rec.Code)
		assert.JSONEq(t, `{"items":[]}`, rec.Body.String())
	})
}

func TestListTasksPagination(t *testing.T) {
	const cursor = "eyJjIjoxNzk3MzU5NDAwMDAwMDAwLCJpIjoiWms0MHNEOHZRZTFZdE42dU9hMmYifQ"

	t.Run("sin parametros delega el valor por defecto al caso de uso", func(t *testing.T) {
		svc := &stubService{list: []domain.Task{sampleTask()}}
		rec := authed(newServer(t, svc), http.MethodGet, "/tasks", "")
		require.Equal(t, http.StatusOK, rec.Code)
		assert.Equal(t, application.ListInput{}, svc.gotList)
	})

	t.Run("reenvia limit y cursor al caso de uso", func(t *testing.T) {
		svc := &stubService{list: []domain.Task{sampleTask()}}
		rec := authed(newServer(t, svc), http.MethodGet, "/tasks?limit=5&cursor="+cursor, "")
		require.Equal(t, http.StatusOK, rec.Code)
		assert.Equal(t, application.ListInput{Limit: 5, Cursor: cursor}, svc.gotList)
	})

	t.Run("incluye nextCursor cuando hay mas paginas", func(t *testing.T) {
		svc := &stubService{list: []domain.Task{sampleTask()}, nextCursor: cursor}
		rec := authed(newServer(t, svc), http.MethodGet, "/tasks?limit=1", "")
		require.Equal(t, http.StatusOK, rec.Code)
		var body map[string]any
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
		assert.Equal(t, cursor, body["nextCursor"])
	})

	t.Run("omite nextCursor en la ultima pagina y en la lista vacia", func(t *testing.T) {
		for _, svc := range []*stubService{{list: []domain.Task{sampleTask()}}, {}} {
			rec := authed(newServer(t, svc), http.MethodGet, "/tasks", "")
			require.Equal(t, http.StatusOK, rec.Code)
			assert.NotContains(t, rec.Body.String(), "nextCursor")
		}
	})

	t.Run("userId en la query se ignora: el usuario sale del JWT", func(t *testing.T) {
		svc := &stubService{}
		rec := authed(newServer(t, svc), http.MethodGet, "/tasks?userId=otro&limit=3", "")
		require.Equal(t, http.StatusOK, rec.Code)
		assert.Equal(t, "user-1", svc.gotUser)
		assert.Equal(t, 3, svc.gotList.Limit)
	})

	t.Run("limit invalido es 422 validation_failed sin llamar al caso de uso", func(t *testing.T) {
		for _, q := range []string{"limit=0", "limit=-1", "limit=101", "limit=abc", "limit=1.5", "limit=", "limit=1&limit=2", "limit=%20", "limit=99999999999999999999"} {
			svc := &stubService{}
			rec := authed(newServer(t, svc), http.MethodGet, "/tasks?"+q, "")
			require.Equal(t, http.StatusUnprocessableEntity, rec.Code, q)
			e := decodeErr(t, rec.Body.Bytes())
			assert.Equal(t, "validation_failed", e.Code, q)
			require.Len(t, e.Details, 1, q)
			assert.Equal(t, "limit", e.Details[0].Field, q)
			assert.Zero(t, svc.calls, q)
		}
	})

	t.Run("cursor vacio, repetido o demasiado largo es 422", func(t *testing.T) {
		for _, q := range []string{"cursor=", "cursor=a&cursor=b", "cursor=" + strings.Repeat("A", 513)} {
			svc := &stubService{}
			rec := authed(newServer(t, svc), http.MethodGet, "/tasks?"+q, "")
			require.Equal(t, http.StatusUnprocessableEntity, rec.Code, q)
			e := decodeErr(t, rec.Body.Bytes())
			assert.Equal(t, "validation_failed", e.Code)
			require.Len(t, e.Details, 1)
			assert.Equal(t, "cursor", e.Details[0].Field)
			assert.Zero(t, svc.calls, q)
		}
	})

	t.Run("cursor invalido segun el caso de uso es 422 y no filtra detalles", func(t *testing.T) {
		svc := &stubService{err: vErr("cursor", "cursor inválido")}
		rec := authed(newServer(t, svc), http.MethodGet, "/tasks?cursor=abc", "")
		require.Equal(t, http.StatusUnprocessableEntity, rec.Code)
		e := decodeErr(t, rec.Body.Bytes())
		assert.Equal(t, "validation_failed", e.Code)
		assert.Equal(t, "cursor", e.Details[0].Field)
	})

	t.Run("fallo del repositorio es 500 generico", func(t *testing.T) {
		rec := authed(newServer(t, &stubService{err: errors.New("firestore: secreto")}), http.MethodGet, "/tasks?limit=2", "")
		require.Equal(t, http.StatusInternalServerError, rec.Code)
		assert.NotContains(t, rec.Body.String(), "secreto")
	})
}

func TestCreateTask(t *testing.T) {
	t.Run("201 con el recurso completo", func(t *testing.T) {
		svc := &stubService{task: sampleTask()}
		rec := authed(newServer(t, svc), http.MethodPost, "/tasks", `{"title":"Comprar leche","description":"Entera"}`)

		require.Equal(t, http.StatusCreated, rec.Code)
		assert.JSONEq(t, `{"id":"7Hq2mXa9PzRtLw3KbN1c","title":"Comprar leche","description":"Entera","completed":false,
			"createdAt":"2026-12-16T09:00:00Z","updatedAt":"2026-12-16T09:00:00Z"}`, rec.Body.String())
		assert.Equal(t, application.CreateInput{Title: "Comprar leche", Description: "Entera"}, svc.gotCreate)
		assert.Equal(t, "user-1", svc.gotUser)
	})

	t.Run("solo titulo", func(t *testing.T) {
		svc := &stubService{task: sampleTask()}
		rec := authed(newServer(t, svc), http.MethodPost, "/tasks", `{"title":"x"}`)
		require.Equal(t, http.StatusCreated, rec.Code)
		assert.Equal(t, application.CreateInput{Title: "x"}, svc.gotCreate)
	})

	t.Run("422 con details cuando el dominio rechaza", func(t *testing.T) {
		svc := &stubService{err: &domain.ValidationError{Fields: []domain.FieldError{{Field: "title", Message: "es obligatorio"}}}}
		rec := authed(newServer(t, svc), http.MethodPost, "/tasks", `{"title":"   "}`)

		require.Equal(t, http.StatusUnprocessableEntity, rec.Code)
		e := decodeErr(t, rec.Body.Bytes())
		assert.Equal(t, "validation_failed", e.Code)
		require.Len(t, e.Details, 1)
		assert.Equal(t, "title", e.Details[0].Field)
		assert.Equal(t, "es obligatorio", e.Details[0].Message)
	})

	t.Run("titulo ausente llega al dominio y da 422", func(t *testing.T) {
		svc := &stubService{err: &domain.ValidationError{Fields: []domain.FieldError{{Field: "title", Message: "es obligatorio"}}}}
		rec := authed(newServer(t, svc), http.MethodPost, "/tasks", `{"description":"solo descripcion"}`)
		assert.Equal(t, http.StatusUnprocessableEntity, rec.Code)
		assert.Equal(t, 1, svc.calls)
	})
}

func TestBadRequestBodies(t *testing.T) {
	bodies := map[string]string{
		"JSON inválido":                   `{"title":`,
		"cuerpo vacío":                    ``,
		"no es un objeto":                 `["x"]`,
		"literal null":                    `null`,
		"campo desconocido userId":        `{"title":"x","userId":"u2"}`,
		"campo de solo lectura id":        `{"title":"x","id":"abc"}`,
		"campo de solo lectura createdAt": `{"title":"x","createdAt":"2026-12-16T09:00:00Z"}`,
		"título de tipo equivocado":       `{"title":123}`,
		"título null":                     `{"title":null}`,
		"descripción de tipo equivocado":  `{"title":"x","description":["a"]}`,
		"descripción null":                `{"title":"x","description":null}`,
		"datos tras el objeto":            `{"title":"x"} {"title":"y"}`,
		"basura tras el objeto":           `{"title":"x"} basura`,
		"cuerpo enorme":                   `{"title":"` + strings.Repeat("a", 2<<20) + `"}`,
	}
	for name, body := range bodies {
		t.Run(name, func(t *testing.T) {
			svc := &stubService{task: sampleTask()}
			rec := authed(newServer(t, svc), http.MethodPost, "/tasks", body)
			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, "invalid_request", decodeErr(t, rec.Body.Bytes()).Code)
			assert.Zero(t, svc.calls)
		})
	}

	t.Run("el mensaje nombra el campo desconocido", func(t *testing.T) {
		rec := authed(newServer(t, &stubService{}), http.MethodPost, "/tasks", `{"title":"x","userId":"u2"}`)
		assert.Equal(t, "campo desconocido: userId", decodeErr(t, rec.Body.Bytes()).Message)
	})
}

func TestUpdateTask(t *testing.T) {
	yes := true

	t.Run("alternar completado", func(t *testing.T) {
		svc := &stubService{task: completedTask()}
		rec := authed(newServer(t, svc), http.MethodPatch, "/tasks/7Hq2mXa9PzRtLw3KbN1c", `{"completed":true}`)

		require.Equal(t, http.StatusOK, rec.Code)
		assert.Equal(t, "7Hq2mXa9PzRtLw3KbN1c", svc.gotID)
		assert.Equal(t, "user-1", svc.gotUser)
		assert.Equal(t, domain.Changes{Completed: &yes}, svc.gotChanges)
		assert.JSONEq(t, `{"id":"7Hq2mXa9PzRtLw3KbN1c","title":"Comprar leche","description":"Entera","completed":true,
			"completedAt":"2026-12-16T15:04:05Z","createdAt":"2026-12-16T09:00:00Z","updatedAt":"2026-12-16T15:04:05Z"}`, rec.Body.String())
	})

	t.Run("editar titulo y description null la elimina", func(t *testing.T) {
		svc := &stubService{task: sampleTask()}
		rec := authed(newServer(t, svc), http.MethodPatch, "/tasks/abc", `{"title":"Nuevo","description":null}`)

		require.Equal(t, http.StatusOK, rec.Code)
		title := "Nuevo"
		assert.Equal(t, domain.Changes{Title: &title, Description: domain.SetText("")}, svc.gotChanges)
	})

	t.Run("description con valor", func(t *testing.T) {
		svc := &stubService{task: sampleTask()}
		authed(newServer(t, svc), http.MethodPatch, "/tasks/abc", `{"description":"otra"}`)
		assert.Equal(t, domain.Changes{Description: domain.SetText("otra")}, svc.gotChanges)
	})

	t.Run("cuerpo vacio {} lo decide el dominio: 422", func(t *testing.T) {
		svc := &stubService{err: &domain.ValidationError{Fields: []domain.FieldError{{Field: "body", Message: "se requiere al menos un campo"}}}}
		rec := authed(newServer(t, svc), http.MethodPatch, "/tasks/abc", `{}`)

		require.Equal(t, http.StatusUnprocessableEntity, rec.Code)
		assert.Equal(t, domain.Changes{}, svc.gotChanges)
		e := decodeErr(t, rec.Body.Bytes())
		assert.Equal(t, "validation_failed", e.Code)
		assert.Equal(t, "body", e.Details[0].Field)
	})

	t.Run("422 por titulo vacio", func(t *testing.T) {
		svc := &stubService{err: &domain.ValidationError{Fields: []domain.FieldError{{Field: "title", Message: "es obligatorio"}}}}
		rec := authed(newServer(t, svc), http.MethodPatch, "/tasks/abc", `{"title":""}`)
		assert.Equal(t, http.StatusUnprocessableEntity, rec.Code)
	})

	t.Run("404 uniforme", func(t *testing.T) {
		svc := &stubService{err: domain.ErrTaskNotFound}
		rec := authed(newServer(t, svc), http.MethodPatch, "/tasks/abc", `{"completed":true}`)
		require.Equal(t, http.StatusNotFound, rec.Code)
		assert.Equal(t, "task_not_found", decodeErr(t, rec.Body.Bytes()).Code)
	})

	bad := map[string]string{
		"campo de solo lectura id":          `{"id":"x","title":"a"}`,
		"campo de solo lectura createdAt":   `{"createdAt":"2026-12-16T09:00:00Z"}`,
		"campo de solo lectura updatedAt":   `{"updatedAt":"2026-12-16T09:00:00Z"}`,
		"campo de solo lectura completedAt": `{"completedAt":"2026-12-16T09:00:00Z"}`,
		"userId":                            `{"userId":"u2","completed":true}`,
		"completed de tipo equivocado":      `{"completed":"yes"}`,
		"completed null":                    `{"completed":null}`,
		"title null":                        `{"title":null}`,
		"title de tipo equivocado":          `{"title":["a"]}`,
		"JSON inválido":                     `{`,
		"sin cuerpo":                        ``,
	}
	for name, body := range bad {
		t.Run("400 "+name, func(t *testing.T) {
			svc := &stubService{task: sampleTask()}
			rec := authed(newServer(t, svc), http.MethodPatch, "/tasks/abc", body)
			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, "invalid_request", decodeErr(t, rec.Body.Bytes()).Code)
			assert.Zero(t, svc.calls)
		})
	}
}

func TestDeleteTask(t *testing.T) {
	t.Run("204 sin cuerpo", func(t *testing.T) {
		svc := &stubService{}
		rec := authed(newServer(t, svc), http.MethodDelete, "/tasks/abc_DEF-123", "")
		require.Equal(t, http.StatusNoContent, rec.Code)
		assert.Empty(t, rec.Body.String())
		assert.Equal(t, "abc_DEF-123", svc.gotID)
		assert.Equal(t, "user-1", svc.gotUser)
	})

	t.Run("404 uniforme", func(t *testing.T) {
		rec := authed(newServer(t, &stubService{err: domain.ErrTaskNotFound}), http.MethodDelete, "/tasks/abc", "")
		require.Equal(t, http.StatusNotFound, rec.Code)
		assert.Equal(t, "task_not_found", decodeErr(t, rec.Body.Bytes()).Code)
	})
}

func TestInvalidTaskID(t *testing.T) {
	ids := map[string]string{
		"caracter fuera del patrón": "bad.id",
		"espacio":                   "bad%20id",
		"65 caracteres":             strings.Repeat("a", 65),
		"unicode":                   "t%C3%A1rea",
		"barra codificada":          "a%2Fb",
		"punto y coma":              "a;b",
	}
	for name, id := range ids {
		for _, m := range []struct{ method, body string }{
			{http.MethodPatch, `{"completed":true}`},
			{http.MethodDelete, ""},
		} {
			t.Run(m.method+" "+name, func(t *testing.T) {
				svc := &stubService{task: sampleTask()}
				rec := authed(newServer(t, svc), m.method, "/tasks/"+id, m.body)
				require.Equal(t, http.StatusBadRequest, rec.Code)
				assert.Equal(t, "invalid_request", decodeErr(t, rec.Body.Bytes()).Code)
				assert.Zero(t, svc.calls)
			})
		}
	}

	t.Run("64 caracteres es válido", func(t *testing.T) {
		svc := &stubService{}
		rec := authed(newServer(t, svc), http.MethodDelete, "/tasks/"+strings.Repeat("a", 64), "")
		assert.Equal(t, http.StatusNoContent, rec.Code)
	})
}

func TestInternalErrorsDoNotLeak(t *testing.T) {
	svc := &stubService{err: errors.New("rpc error: code = Unavailable desc = firestore.googleapis.com secret-detail")}
	h := newServer(t, svc)

	for _, r := range []struct{ method, path, body string }{
		{http.MethodGet, "/tasks", ""},
		{http.MethodPost, "/tasks", `{"title":"x"}`},
		{http.MethodPatch, "/tasks/abc", `{"completed":true}`},
		{http.MethodDelete, "/tasks/abc", ""},
	} {
		rec := authed(h, r.method, r.path, r.body)
		require.Equal(t, http.StatusInternalServerError, rec.Code, r.method)
		e := decodeErr(t, rec.Body.Bytes())
		assert.Equal(t, "internal_error", e.Code)
		assert.NotContains(t, rec.Body.String(), "secret-detail")
	}
}

func TestPanicIsRecoveredAs500(t *testing.T) {
	svc := &panicService{}
	h := newServerWith(t, svc)
	rec := authed(h, http.MethodGet, "/tasks", "")
	require.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.Equal(t, "internal_error", decodeErr(t, rec.Body.Bytes()).Code)
}

func TestUnknownRoutesAndMethods(t *testing.T) {
	h := newServer(t, &stubService{})

	rec := authed(h, http.MethodGet, "/nope", "")
	assert.Equal(t, http.StatusNotFound, rec.Code)
	assert.Equal(t, "invalid_request", decodeErr(t, rec.Body.Bytes()).Code)

	rec = authed(h, http.MethodGet, "/tasks/", "")
	assert.Equal(t, http.StatusNotFound, rec.Code)

	rec = authed(h, http.MethodPut, "/tasks", `{}`)
	assert.Equal(t, http.StatusMethodNotAllowed, rec.Code)
	assert.Equal(t, "GET, POST", rec.Header().Get("Allow"))
	assert.Equal(t, "invalid_request", decodeErr(t, rec.Body.Bytes()).Code)

	rec = authed(h, http.MethodGet, "/tasks/abc", "")
	assert.Equal(t, http.StatusMethodNotAllowed, rec.Code)
	assert.Equal(t, "PATCH, DELETE", rec.Header().Get("Allow"))
}

func TestResponseHeaders(t *testing.T) {
	h := newServer(t, &stubService{task: sampleTask()})
	for _, rec := range []interface {
		Header() http.Header
	}{
		authed(h, http.MethodGet, "/tasks", ""),
		authed(h, http.MethodPost, "/tasks", `{"title":"x"}`),
		authed(h, http.MethodDelete, "/tasks/abc", ""),
		authed(h, http.MethodPost, "/tasks", `{`),
		do(h, http.MethodGet, "/tasks", "", ""),
	} {
		assert.Equal(t, "nosniff", rec.Header().Get("X-Content-Type-Options"))
		assert.Equal(t, "no-store", rec.Header().Get("Cache-Control"))
		assert.Empty(t, rec.Header().Values("Set-Cookie"), "el servicio nunca emite cookies")
	}
}
