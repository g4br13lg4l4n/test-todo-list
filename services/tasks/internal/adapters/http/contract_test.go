package httpapi_test

// Test de contrato: comprueba que los handlers responden como declara
// contracts/openapi/tasks.yaml (estado, cabeceras y esquema del cuerpo) y que
// aceptan los ejemplos de petición del propio contrato. Usa un validador mínimo
// del subconjunto de JSON Schema que emplea tasks.yaml en lugar de una
// dependencia OpenAPI completa; si el contrato usa una palabra clave no
// soportada, el test falla en vez de ignorarla en silencio.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gopkg.in/yaml.v3"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/domain"
)

type node = map[string]any

type spec struct{ doc node }

func loadSpec(t *testing.T) *spec {
	t.Helper()
	path := filepath.Join("..", "..", "..", "..", "..", "contracts", "openapi", "tasks.yaml")
	raw, err := os.ReadFile(path)
	require.NoError(t, err, "no se pudo leer el contrato")
	var doc node
	require.NoError(t, yaml.Unmarshal(raw, &doc))
	return &spec{doc: doc}
}

func (s *spec) lookup(ref string) node {
	parts := strings.Split(strings.TrimPrefix(ref, "#/"), "/")
	var cur any = s.doc
	for _, p := range parts {
		m, ok := cur.(node)
		if !ok {
			panic("referencia inválida: " + ref)
		}
		cur = m[p]
	}
	m, ok := cur.(node)
	if !ok {
		panic("referencia sin destino: " + ref)
	}
	return m
}

// resolve sigue $ref hasta un nodo concreto.
func (s *spec) resolve(n node) node {
	for {
		ref, ok := n["$ref"].(string)
		if !ok {
			return n
		}
		n = s.lookup(ref)
	}
}

func (s *spec) child(n node, keys ...string) node {
	cur := s.resolve(n)
	for _, k := range keys {
		next, ok := cur[k].(node)
		if !ok {
			return nil
		}
		cur = s.resolve(next)
	}
	return cur
}

type operation struct {
	id, method, path string
	node             node
}

func (s *spec) operations() []operation {
	var ops []operation
	for path, item := range s.doc["paths"].(node) {
		for method, op := range item.(node) {
			if m, ok := op.(node); ok && m["operationId"] != nil {
				ops = append(ops, operation{id: m["operationId"].(string), method: strings.ToUpper(method), path: path, node: m})
			}
		}
	}
	sort.Slice(ops, func(i, j int) bool { return ops[i].id < ops[j].id })
	return ops
}

var supportedKeywords = map[string]bool{
	"$ref": true, "type": true, "enum": true, "minLength": true, "maxLength": true, "pattern": true,
	"format": true, "required": true, "properties": true, "additionalProperties": true, "items": true,
	// anotaciones sin efecto de validación
	"description": true, "readOnly": true, "examples": true, "example": true, "title": true,
}

// validate devuelve las violaciones de v frente al esquema.
func (s *spec) validate(schema node, v any, path string) []string {
	schema = s.resolve(schema)
	for k := range schema {
		if !supportedKeywords[k] {
			return []string{fmt.Sprintf("%s: palabra clave de esquema no soportada por el validador de contrato: %s", path, k)}
		}
	}
	var errs []string
	if t, ok := schema["type"]; ok && !matchesType(t, v) {
		return []string{fmt.Sprintf("%s: se esperaba tipo %v y llegó %T", path, t, v)}
	}
	if enum, ok := schema["enum"].([]any); ok {
		found := false
		for _, e := range enum {
			found = found || e == v
		}
		if !found {
			errs = append(errs, fmt.Sprintf("%s: %v no está en el enum %v", path, v, enum))
		}
	}
	switch val := v.(type) {
	case string:
		n := utf8.RuneCountInString(val)
		if m, ok := schema["minLength"].(int); ok && n < m {
			errs = append(errs, fmt.Sprintf("%s: longitud %d < minLength %d", path, n, m))
		}
		if m, ok := schema["maxLength"].(int); ok && n > m {
			errs = append(errs, fmt.Sprintf("%s: longitud %d > maxLength %d", path, n, m))
		}
		if p, ok := schema["pattern"].(string); ok && !regexp.MustCompile(p).MatchString(val) {
			errs = append(errs, fmt.Sprintf("%s: %q no cumple el patrón %s", path, val, p))
		}
		if schema["format"] == "date-time" {
			if _, err := time.Parse(time.RFC3339Nano, val); err != nil || !strings.HasSuffix(val, "Z") {
				errs = append(errs, fmt.Sprintf("%s: %q no es un date-time RFC 3339 en UTC", path, val))
			}
		}
	case node:
		props, _ := schema["properties"].(node)
		if req, ok := schema["required"].([]any); ok {
			for _, r := range req {
				if _, present := val[r.(string)]; !present {
					errs = append(errs, fmt.Sprintf("%s: falta el campo requerido %s", path, r))
				}
			}
		}
		for k, child := range val {
			ps, known := props[k].(node)
			if !known {
				if schema["additionalProperties"] == false {
					errs = append(errs, fmt.Sprintf("%s: campo no declarado %s", path, k))
				}
				continue
			}
			errs = append(errs, s.validate(ps, child, path+"."+k)...)
		}
	case []any:
		if items, ok := schema["items"].(node); ok {
			for i, it := range val {
				errs = append(errs, s.validate(items, it, path+"["+strconv.Itoa(i)+"]")...)
			}
		}
	}
	return errs
}

func matchesType(t any, v any) bool {
	var types []any
	switch tt := t.(type) {
	case string:
		types = []any{tt}
	case []any:
		types = tt
	}
	for _, ty := range types {
		switch ty {
		case "null":
			if v == nil {
				return true
			}
		case "string":
			if _, ok := v.(string); ok {
				return true
			}
		case "boolean":
			if _, ok := v.(bool); ok {
				return true
			}
		case "number", "integer":
			if _, ok := v.(float64); ok {
				return true
			}
		case "object":
			if _, ok := v.(node); ok {
				return true
			}
		case "array":
			if _, ok := v.([]any); ok {
				return true
			}
		}
	}
	return false
}

// jsonValue decodifica a los mismos tipos que usa el validador.
func jsonValue(t *testing.T, raw string) any {
	t.Helper()
	var v any
	require.NoError(t, json.Unmarshal([]byte(raw), &v), raw)
	return normalize(v)
}

func normalize(v any) any {
	if m, ok := v.(map[string]any); ok {
		out := node{}
		for k, c := range m {
			out[k] = normalize(c)
		}
		return out
	}
	if a, ok := v.([]any); ok {
		for i := range a {
			a[i] = normalize(a[i])
		}
	}
	return v
}

func TestValidatorDetectsViolations(t *testing.T) {
	s := loadSpec(t)
	task := s.lookup("#/components/schemas/Task")

	ok := `{"id":"abc","title":"x","completed":false,"createdAt":"2026-12-16T09:00:00Z","updatedAt":"2026-12-16T09:00:00Z"}`
	assert.Empty(t, s.validate(task, jsonValue(t, ok), "$"))

	for name, body := range map[string]string{
		"campo extra":     `{"id":"abc","title":"x","completed":false,"createdAt":"2026-12-16T09:00:00Z","updatedAt":"2026-12-16T09:00:00Z","userId":"u"}`,
		"falta requerido": `{"id":"abc","title":"x","createdAt":"2026-12-16T09:00:00Z","updatedAt":"2026-12-16T09:00:00Z"}`,
		"tipo erróneo":    `{"id":"abc","title":"x","completed":"no","createdAt":"2026-12-16T09:00:00Z","updatedAt":"2026-12-16T09:00:00Z"}`,
		"fecha inválida":  `{"id":"abc","title":"x","completed":false,"createdAt":"ayer","updatedAt":"2026-12-16T09:00:00Z"}`,
		"id con patrón":   `{"id":"a b","title":"x","completed":false,"createdAt":"2026-12-16T09:00:00Z","updatedAt":"2026-12-16T09:00:00Z"}`,
		"título largo":    `{"id":"abc","title":"` + strings.Repeat("x", 201) + `","completed":false,"createdAt":"2026-12-16T09:00:00Z","updatedAt":"2026-12-16T09:00:00Z"}`,
	} {
		assert.NotEmpty(t, s.validate(task, jsonValue(t, body), "$"), name)
	}
	assert.NotEmpty(t, s.validate(s.lookup("#/components/schemas/Error"), jsonValue(t, `{"code":"teapot","message":"m"}`), "$"), "code fuera del enum")
}

// scenario ejercita una operación con una respuesta concreta.
type scenario struct {
	opID   string
	name   string
	method string
	path   string
	body   string
	auth   bool
	svc    *stubService
	status int
}

func vErr(field, msg string) error {
	return &domain.ValidationError{Fields: []domain.FieldError{{Field: field, Message: msg}}}
}

func scenarios() []scenario {
	notFound, boom := domain.ErrTaskNotFound, fmt.Errorf("fallo interno")
	return []scenario{
		{"listTasks", "con tareas", "GET", "/tasks", "", true, &stubService{list: []domain.Task{completedTask(), sampleTask()}}, 200},
		{"listTasks", "con página siguiente", "GET", "/tasks?limit=2", "", true,
			&stubService{list: []domain.Task{completedTask(), sampleTask()}, nextCursor: "eyJjIjoxNzk3MzU5NDAwMDAwMDAwLCJpIjoiWms0MHNEOHZRZTFZdE42dU9hMmYifQ"}, 200},
		{"listTasks", "vacía", "GET", "/tasks", "", true, &stubService{}, 200},
		{"listTasks", "limit fuera de rango", "GET", "/tasks?limit=0", "", true, &stubService{}, 422},
		{"listTasks", "cursor inválido", "GET", "/tasks?cursor=abc", "", true, &stubService{err: vErr("cursor", "cursor inválido")}, 422},
		{"listTasks", "sin token", "GET", "/tasks", "", false, &stubService{}, 401},
		{"listTasks", "error interno", "GET", "/tasks", "", true, &stubService{err: boom}, 500},

		{"createTask", "creada", "POST", "/tasks", `{"title":"Comprar leche","description":"Entera"}`, true, &stubService{task: sampleTask()}, 201},
		{"createTask", "cuerpo inválido", "POST", "/tasks", `{"title":"x","userId":"u2"}`, true, &stubService{}, 400},
		{"createTask", "sin token", "POST", "/tasks", `{"title":"x"}`, false, &stubService{}, 401},
		{"createTask", "título vacío", "POST", "/tasks", `{"title":""}`, true, &stubService{err: vErr("title", "es obligatorio")}, 422},
		{"createTask", "error interno", "POST", "/tasks", `{"title":"x"}`, true, &stubService{err: boom}, 500},

		{"updateTask", "completada", "PATCH", "/tasks/abc", `{"completed":true}`, true, &stubService{task: completedTask()}, 200},
		{"updateTask", "campo de solo lectura", "PATCH", "/tasks/abc", `{"id":"x"}`, true, &stubService{}, 400},
		{"updateTask", "id inválido", "PATCH", "/tasks/a.b", `{"completed":true}`, true, &stubService{}, 400},
		{"updateTask", "sin token", "PATCH", "/tasks/abc", `{"completed":true}`, false, &stubService{}, 401},
		{"updateTask", "no encontrada", "PATCH", "/tasks/abc", `{"completed":true}`, true, &stubService{err: notFound}, 404},
		{"updateTask", "cuerpo vacío", "PATCH", "/tasks/abc", `{}`, true, &stubService{err: vErr("body", "se requiere al menos un campo")}, 422},
		{"updateTask", "error interno", "PATCH", "/tasks/abc", `{"completed":true}`, true, &stubService{err: boom}, 500},

		{"deleteTask", "eliminada", "DELETE", "/tasks/abc", "", true, &stubService{}, 204},
		{"deleteTask", "id inválido", "DELETE", "/tasks/a.b", "", true, &stubService{}, 400},
		{"deleteTask", "sin token", "DELETE", "/tasks/abc", "", false, &stubService{}, 401},
		{"deleteTask", "no encontrada", "DELETE", "/tasks/abc", "", true, &stubService{err: notFound}, 404},
		{"deleteTask", "error interno", "DELETE", "/tasks/abc", "", true, &stubService{err: boom}, 500},
	}
}

func TestResponsesMatchContract(t *testing.T) {
	s := loadSpec(t)
	ops := map[string]operation{}
	for _, op := range s.operations() {
		ops[op.id] = op
	}

	for _, sc := range scenarios() {
		t.Run(sc.opID+"/"+sc.name, func(t *testing.T) {
			op, ok := ops[sc.opID]
			require.True(t, ok, "operación %s ausente del contrato", sc.opID)
			assert.Equal(t, op.method, sc.method)
			routePath, _, _ := strings.Cut(sc.path, "?")
			assert.Equal(t, strings.ReplaceAll(op.path, "{id}", "abc"), strings.ReplaceAll(routePath, "a.b", "abc"))

			h := newServer(t, sc.svc)
			auth := ""
			if sc.auth {
				auth = "Bearer " + validToken
			}
			rec := do(h, sc.method, sc.path, sc.body, auth)
			require.Equal(t, sc.status, rec.Code, rec.Body.String())

			resp := s.child(op.node, "responses", strconv.Itoa(sc.status))
			require.NotNil(t, resp, "%s no declara la respuesta %d en el contrato", sc.opID, sc.status)

			if sc.status == http.StatusNoContent {
				assert.Empty(t, rec.Body.String())
				assert.Nil(t, s.child(resp, "content"), "204 no declara cuerpo")
				return
			}
			assert.Contains(t, rec.Header().Get("Content-Type"), "application/json")
			schema := s.child(resp, "content", "application/json", "schema")
			require.NotNil(t, schema)
			assert.Empty(t, s.validate(schema, jsonValue(t, rec.Body.String()), "$"), rec.Body.String())

			if headers := s.child(resp, "headers"); headers != nil {
				for name := range headers {
					assert.NotEmpty(t, rec.Header().Get(name), "cabecera %s declarada en el contrato", name)
				}
			}
			if sc.status == http.StatusUnauthorized {
				assert.Equal(t, "Bearer", rec.Header().Get("WWW-Authenticate"))
			}
		})
	}
}

func TestEveryContractOperationAndStatusIsExercised(t *testing.T) {
	s := loadSpec(t)
	covered := map[string]bool{}
	for _, sc := range scenarios() {
		covered[sc.opID+" "+strconv.Itoa(sc.status)] = true
	}
	for _, op := range s.operations() {
		for status := range s.child(op.node, "responses") {
			assert.True(t, covered[op.id+" "+status], "%s %s no tiene escenario de contrato", op.id, status)
		}
	}
	assert.Len(t, s.operations(), 4)
}

func TestContractExamplesAreValid(t *testing.T) {
	s := loadSpec(t)

	for _, op := range s.operations() {
		// Los ejemplos de respuesta cumplen su propio esquema.
		for status := range s.child(op.node, "responses") {
			resp := s.child(op.node, "responses", status)
			schema := s.child(resp, "content", "application/json", "schema")
			for name, ex := range s.child(resp, "content", "application/json", "examples") {
				v := ex.(node)["value"]
				assert.Empty(t, s.validate(schema, normalize(v), "$"), "%s %s ejemplo %s", op.id, status, name)
			}
		}

		// Los ejemplos de petición los aceptan los handlers.
		reqSchemaHolder := s.child(op.node, "requestBody", "content", "application/json")
		if reqSchemaHolder == nil {
			continue
		}
		for name, ex := range s.child(reqSchemaHolder, "examples") {
			raw, err := json.Marshal(ex.(node)["value"])
			require.NoError(t, err)
			svc := &stubService{task: sampleTask()}
			rec := authed(newServer(t, svc), op.method, strings.ReplaceAll(op.path, "{id}", "abc"), string(raw))
			assert.Less(t, rec.Code, 300, "%s ejemplo %s: %s", op.id, name, rec.Body.String())
		}
	}
}

// TestListQueryParametersMatchContract deriva los límites de limit y cursor del
// propio contrato y comprueba que el handler los aplica igual: dentro de rango
// 200 y fuera de rango 422 validation_failed.
func TestListQueryParametersMatchContract(t *testing.T) {
	s := loadSpec(t)
	var list operation
	for _, op := range s.operations() {
		if op.id == "listTasks" {
			list = op
		}
	}
	params := map[string]node{}
	for _, p := range list.node["parameters"].([]any) {
		pn := s.resolve(p.(node))
		assert.Equal(t, "query", pn["in"])
		params[pn["name"].(string)] = pn
	}
	require.Contains(t, params, "limit")
	require.Contains(t, params, "cursor")

	limit := s.resolve(params["limit"]["schema"].(node))
	min, max := limit["minimum"].(int), limit["maximum"].(int)
	assert.Equal(t, 20, limit["default"])

	status := func(q string) int {
		return authed(newServer(t, &stubService{}), http.MethodGet, "/tasks?"+q, "").Code
	}
	assert.Equal(t, http.StatusOK, status("limit="+strconv.Itoa(min)))
	assert.Equal(t, http.StatusOK, status("limit="+strconv.Itoa(max)))
	assert.Equal(t, http.StatusUnprocessableEntity, status("limit="+strconv.Itoa(min-1)))
	assert.Equal(t, http.StatusUnprocessableEntity, status("limit="+strconv.Itoa(max+1)))

	cursor := s.resolve(params["cursor"]["schema"].(node))
	maxLen := cursor["maxLength"].(int)
	assert.Equal(t, http.StatusUnprocessableEntity, status("cursor="+strings.Repeat("A", maxLen+1)))
}
