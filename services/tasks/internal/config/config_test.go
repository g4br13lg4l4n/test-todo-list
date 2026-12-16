package config_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/config"
)

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func valid() map[string]string {
	return map[string]string{
		"JWT_ISSUER":           "https://gateway.qa.example.com",
		"JWT_AUDIENCE":         "todo-list-api-qa",
		"FIRESTORE_PROJECT_ID": "todo-list-qa",
	}
}

func TestLoad_Defaults(t *testing.T) {
	cfg, err := config.Load(env(valid()))
	require.NoError(t, err)
	assert.Equal(t, "8080", cfg.Port)
	assert.Equal(t, "https://gateway.qa.example.com", cfg.JWTIssuer)
	assert.Equal(t, "todo-list-api-qa", cfg.JWTAudience)
	assert.Equal(t, "https://gateway.qa.example.com/.well-known/jwks.json", cfg.JWKSURL, "por defecto se deriva del issuer")
	assert.Equal(t, "todo-list-qa", cfg.FirestoreProjectID)
}

func TestLoad_Overrides(t *testing.T) {
	m := valid()
	m["PORT"] = "9000"
	m["JWKS_URL"] = "https://gateway.internal.example.com/jwks"
	cfg, err := config.Load(env(m))
	require.NoError(t, err)
	assert.Equal(t, "9000", cfg.Port)
	assert.Equal(t, "https://gateway.internal.example.com/jwks", cfg.JWKSURL)
}

func TestLoad_ProjectFallsBackToGoogleCloudProject(t *testing.T) {
	m := valid()
	delete(m, "FIRESTORE_PROJECT_ID")
	m["GOOGLE_CLOUD_PROJECT"] = "otro-proyecto"
	cfg, err := config.Load(env(m))
	require.NoError(t, err)
	assert.Equal(t, "otro-proyecto", cfg.FirestoreProjectID)
}

func TestLoad_LocalDevelopment(t *testing.T) {
	cfg, err := config.Load(env(map[string]string{
		"JWT_ISSUER":           "http://localhost:3000",
		"JWT_AUDIENCE":         "todo-list-api-local",
		"FIRESTORE_PROJECT_ID": "demo-todo-list",
	}))
	require.NoError(t, err)
	assert.Equal(t, "http://localhost:3000/.well-known/jwks.json", cfg.JWKSURL, "http solo se admite en loopback")
}

func TestLoad_Invalid(t *testing.T) {
	cases := map[string]func(map[string]string){
		"falta issuer":            func(m map[string]string) { delete(m, "JWT_ISSUER") },
		"issuer con barra final":  func(m map[string]string) { m["JWT_ISSUER"] = "https://gateway.qa.example.com/" },
		"issuer no es URL":        func(m map[string]string) { m["JWT_ISSUER"] = "gateway" },
		"issuer con esquema ftp":  func(m map[string]string) { m["JWT_ISSUER"] = "ftp://gateway.example.com" },
		"issuer con query":        func(m map[string]string) { m["JWT_ISSUER"] = "https://gateway.example.com?x=1" },
		"falta audience":          func(m map[string]string) { delete(m, "JWT_AUDIENCE") },
		"audience en blanco":      func(m map[string]string) { m["JWT_AUDIENCE"] = "  " },
		"falta proyecto":          func(m map[string]string) { delete(m, "FIRESTORE_PROJECT_ID") },
		"puerto no numérico":      func(m map[string]string) { m["PORT"] = "abc" },
		"puerto fuera de rango":   func(m map[string]string) { m["PORT"] = "70000" },
		"JWKS por http en remoto": func(m map[string]string) { m["JWKS_URL"] = "http://gateway.example.com/jwks" },
		"JWKS no es URL":          func(m map[string]string) { m["JWKS_URL"] = "no-url" },
		"issuer http en remoto":   func(m map[string]string) { m["JWT_ISSUER"] = "http://gateway.example.com" },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			m := valid()
			mutate(m)
			_, err := config.Load(env(m))
			assert.Error(t, err)
		})
	}
}

func TestLoad_ReportsAllProblemsAtOnce(t *testing.T) {
	_, err := config.Load(env(map[string]string{}))
	require.Error(t, err)
	for _, name := range []string{"JWT_ISSUER", "JWT_AUDIENCE", "FIRESTORE_PROJECT_ID"} {
		assert.ErrorContains(t, err, name)
	}
}
