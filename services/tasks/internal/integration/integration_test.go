package integration_test

// Prueba de punta a punta del servicio ensamblado: JWT ES256 real verificado
// contra un JWKS servido por httptest, handlers HTTP, casos de uso y el
// adaptador Firestore contra el emulador. Se omite sin FIRESTORE_EMULATOR_HOST.

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	gcfirestore "cloud.google.com/go/firestore"
	"github.com/golang-jwt/jwt/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/adapters/auth"
	fsadapter "github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/adapters/firestore"
	httpapi "github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/adapters/http"
	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/application"
)

const (
	issuer   = "https://gateway.test.example.com"
	audience = "todo-list-api-local"
)

type realClock struct{}

func (realClock) Now() time.Time { return time.Now() }

type env struct {
	srv *httptest.Server
	key *ecdsa.PrivateKey
}

func setup(t *testing.T) *env {
	t.Helper()
	if os.Getenv("FIRESTORE_EMULATOR_HOST") == "" {
		t.Skip("FIRESTORE_EMULATOR_HOST no está definido: se omite la prueba de integración (ver services/tasks/README.md)")
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)

	jwks := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"keys": []map[string]string{{
			"kty": "EC", "crv": "P-256", "kid": "k1", "use": "sig", "alg": "ES256",
			"x": base64.RawURLEncoding.EncodeToString(key.X.FillBytes(make([]byte, 32))),
			"y": base64.RawURLEncoding.EncodeToString(key.Y.FillBytes(make([]byte, 32))),
		}}})
	}))
	t.Cleanup(jwks.Close)

	client, err := gcfirestore.NewClient(context.Background(), "demo-todo-list")
	require.NoError(t, err)
	t.Cleanup(func() { _ = client.Close() })

	verifier := auth.NewVerifier(auth.Config{Issuer: issuer, Audience: audience, JWKSURL: jwks.URL})
	svc := application.NewService(fsadapter.NewRepository(client), realClock{})
	api := httptest.NewServer(httpapi.NewHandler(svc, verifier, slog.New(slog.NewTextHandler(io.Discard, nil))))
	t.Cleanup(api.Close)
	return &env{srv: api, key: key}
}

func (e *env) token(t *testing.T, sub string) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodES256, jwt.MapClaims{
		"iss": issuer, "aud": audience, "sub": sub,
		"iat": time.Now().Unix(), "exp": time.Now().Add(10 * time.Minute).Unix(),
	})
	tok.Header["kid"] = "k1"
	s, err := tok.SignedString(e.key)
	require.NoError(t, err)
	return s
}

func (e *env) call(t *testing.T, token, method, path, body string) (int, map[string]any) {
	t.Helper()
	req, err := http.NewRequest(method, e.srv.URL+path, strings.NewReader(body))
	require.NoError(t, err)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	var out map[string]any
	if len(raw) > 0 {
		require.NoError(t, json.Unmarshal(raw, &out), string(raw))
	}
	return resp.StatusCode, out
}

func TestTaskLifecycle(t *testing.T) {
	e := setup(t)
	alice := e.token(t, fmt.Sprintf("alice-%d", time.Now().UnixNano()))
	bob := e.token(t, fmt.Sprintf("bob-%d", time.Now().UnixNano()))

	status, body := e.call(t, alice, http.MethodPost, "/tasks", `{"title":"  Comprar leche ","description":"Entera"}`)
	require.Equal(t, http.StatusCreated, status)
	id := body["id"].(string)
	assert.Equal(t, "Comprar leche", body["title"])
	assert.Equal(t, false, body["completed"])

	status, body = e.call(t, alice, http.MethodGet, "/tasks", "")
	require.Equal(t, http.StatusOK, status)
	assert.Len(t, body["items"], 1)

	status, body = e.call(t, alice, http.MethodPatch, "/tasks/"+id, `{"completed":true}`)
	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, true, body["completed"])
	assert.NotEmpty(t, body["completedAt"])

	status, body = e.call(t, alice, http.MethodPatch, "/tasks/"+id, `{"completed":false,"description":null}`)
	require.Equal(t, http.StatusOK, status)
	assert.NotContains(t, body, "completedAt")
	assert.NotContains(t, body, "description")

	status, body = e.call(t, alice, http.MethodPatch, "/tasks/"+id, `{}`)
	assert.Equal(t, http.StatusUnprocessableEntity, status)
	assert.Equal(t, "validation_failed", body["code"])

	// Otro usuario no ve ni toca la tarea: 404 indistinguible de inexistente.
	status, body = e.call(t, bob, http.MethodGet, "/tasks", "")
	require.Equal(t, http.StatusOK, status)
	assert.Empty(t, body["items"])
	status, body = e.call(t, bob, http.MethodDelete, "/tasks/"+id, "")
	assert.Equal(t, http.StatusNotFound, status)
	assert.Equal(t, "task_not_found", body["code"])

	status, _ = e.call(t, alice, http.MethodDelete, "/tasks/"+id, "")
	assert.Equal(t, http.StatusNoContent, status)
	status, body = e.call(t, alice, http.MethodDelete, "/tasks/"+id, "")
	assert.Equal(t, http.StatusNotFound, status)
	assert.Equal(t, "task_not_found", body["code"])
}

func TestRejectsMissingAndForgedTokens(t *testing.T) {
	e := setup(t)

	status, body := e.call(t, "", http.MethodGet, "/tasks", "")
	assert.Equal(t, http.StatusUnauthorized, status)
	assert.Equal(t, "unauthorized", body["code"])

	other, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	forged := (&env{key: other}).token(t, "alice")
	status, _ = e.call(t, forged, http.MethodGet, "/tasks", "")
	assert.Equal(t, http.StatusUnauthorized, status)
}

func TestListPaginationEndToEnd(t *testing.T) {
	e := setup(t)
	alice := e.token(t, fmt.Sprintf("alice-pag-%d", time.Now().UnixNano()))
	bob := e.token(t, fmt.Sprintf("bob-pag-%d", time.Now().UnixNano()))

	for i := 1; i <= 5; i++ {
		status, _ := e.call(t, alice, http.MethodPost, "/tasks", fmt.Sprintf(`{"title":"tarea %d"}`, i))
		require.Equal(t, http.StatusCreated, status)
		time.Sleep(3 * time.Millisecond) // createdAt distinto (precisión de milisegundo)
	}

	var titles []string
	path := "/tasks?limit=2"
	for pages := 0; pages < 5; pages++ {
		status, body := e.call(t, alice, http.MethodGet, path, "")
		require.Equal(t, http.StatusOK, status)
		for _, it := range body["items"].([]any) {
			titles = append(titles, it.(map[string]any)["title"].(string))
		}
		next, more := body["nextCursor"].(string)
		if !more {
			break
		}
		path = "/tasks?limit=2&cursor=" + next
	}
	assert.Equal(t, []string{"tarea 5", "tarea 4", "tarea 3", "tarea 2", "tarea 1"}, titles)

	status, body := e.call(t, alice, http.MethodGet, "/tasks?cursor=no-es-un-cursor", "")
	assert.Equal(t, http.StatusUnprocessableEntity, status)
	assert.Equal(t, "validation_failed", body["code"])

	// El cursor de Alice no da acceso a nada de Bob ni al revés.
	status, body = e.call(t, alice, http.MethodGet, "/tasks?limit=1", "")
	require.Equal(t, http.StatusOK, status)
	cursor := body["nextCursor"].(string)
	status, body = e.call(t, bob, http.MethodGet, "/tasks?cursor="+cursor, "")
	require.Equal(t, http.StatusOK, status)
	assert.Empty(t, body["items"])
}
