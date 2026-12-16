package httpapi_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAuthMiddleware(t *testing.T) {
	cases := map[string]string{
		"sin cabecera":       "",
		"esquema Basic":      "Basic dXNlcjpwYXNz",
		"Bearer sin token":   "Bearer ",
		"Bearer solo":        "Bearer",
		"token rechazado":    "Bearer otro-token",
		"token con espacios": "Bearer good-token extra",
		"sin esquema":        "good-token",
	}
	for name, header := range cases {
		t.Run(name, func(t *testing.T) {
			svc := &stubService{}
			rec := do(newServer(t, svc), http.MethodGet, "/tasks", "", header)

			assert.Equal(t, http.StatusUnauthorized, rec.Code)
			assert.Equal(t, "Bearer", rec.Header().Get("WWW-Authenticate"))
			assert.Equal(t, "application/json; charset=utf-8", rec.Header().Get("Content-Type"))
			var body map[string]any
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
			assert.Equal(t, "unauthorized", body["code"])
			assert.NotEmpty(t, body["message"])
			assert.Zero(t, svc.calls, "sin autenticar no se llega al caso de uso")
		})
	}
}

func TestAuthMiddleware_EveryRouteIsProtected(t *testing.T) {
	for _, r := range []struct{ method, path, body string }{
		{http.MethodGet, "/tasks", ""},
		{http.MethodPost, "/tasks", `{"title":"x"}`},
		{http.MethodPatch, "/tasks/abc", `{"completed":true}`},
		{http.MethodDelete, "/tasks/abc", ""},
		{http.MethodGet, "/no-existe", ""},
		{http.MethodPut, "/tasks", ""},
	} {
		svc := &stubService{}
		rec := do(newServer(t, svc), r.method, r.path, r.body, "")
		assert.Equal(t, http.StatusUnauthorized, rec.Code, "%s %s", r.method, r.path)
		assert.Zero(t, svc.calls)
	}
}

func TestAuthMiddleware_SchemeIsCaseInsensitive(t *testing.T) {
	svc := &stubService{}
	rec := do(newServer(t, svc), http.MethodGet, "/tasks", "", "bearer "+validToken)
	assert.Equal(t, http.StatusOK, rec.Code)
}

func TestUserIDComesOnlyFromVerifiedToken(t *testing.T) {
	svc := &stubService{task: sampleTask()}
	h := newServer(t, svc)

	// Intentos de colar otro userId por query y por cabecera: se ignoran.
	rec := do(h, http.MethodGet, "/tasks?userId=attacker&uid=attacker", "", "Bearer "+validToken)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, "user-1", svc.gotUser)

	req := authedReq(t, h, "/tasks", map[string]string{"X-User-Id": "attacker"})
	assert.Equal(t, http.StatusOK, req.Code)
	assert.Equal(t, "user-1", svc.gotUser)

	// Y por el cuerpo: es un campo desconocido, 400, y no llega al servicio.
	svc.calls = 0
	rec = authed(h, http.MethodPost, "/tasks", `{"title":"x","userId":"attacker"}`)
	assert.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Zero(t, svc.calls)
}
