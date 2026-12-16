package auth_test

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/adapters/auth"
)

const (
	issuer   = "https://gateway.qa.example.com"
	audience = "todo-list-api-qa"
)

var now = time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC)

// jwksServer sirve un JWKS mutable y cuenta las lecturas.
type jwksServer struct {
	*httptest.Server
	mu     sync.Mutex
	keys   map[string]*ecdsa.PublicKey
	status int
	hits   atomic.Int32
}

func newJWKSServer(t *testing.T, keys map[string]*ecdsa.PublicKey) *jwksServer {
	t.Helper()
	s := &jwksServer{keys: keys, status: http.StatusOK}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		s.hits.Add(1)
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.status != http.StatusOK {
			w.WriteHeader(s.status)
			return
		}
		type jwk struct {
			Kty string `json:"kty"`
			Crv string `json:"crv,omitempty"`
			Kid string `json:"kid"`
			Use string `json:"use,omitempty"`
			Alg string `json:"alg,omitempty"`
			X   string `json:"x,omitempty"`
			Y   string `json:"y,omitempty"`
			N   string `json:"n,omitempty"`
			E   string `json:"e,omitempty"`
		}
		var out struct {
			Keys []jwk `json:"keys"`
		}
		for kid, k := range s.keys {
			xb, yb := k.X.FillBytes(make([]byte, 32)), k.Y.FillBytes(make([]byte, 32))
			out.Keys = append(out.Keys, jwk{Kty: "EC", Crv: "P-256", Kid: kid, Use: "sig", Alg: "ES256",
				X: base64.RawURLEncoding.EncodeToString(xb), Y: base64.RawURLEncoding.EncodeToString(yb)})
		}
		// Claves que el verificador debe ignorar sin fallar.
		out.Keys = append(out.Keys,
			jwk{Kty: "RSA", Kid: "rsa", N: "AQAB", E: "AQAB"},
			jwk{Kty: "EC", Crv: "P-384", Kid: "p384", X: "AA", Y: "AA"},
			jwk{Kty: "EC", Crv: "P-256", Kid: "enc", Use: "enc", X: "AA", Y: "AA"},
		)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(out)
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *jwksServer) setKeys(keys map[string]*ecdsa.PublicKey) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.keys = keys
}

func (s *jwksServer) setStatus(code int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.status = code
}

func genKey(t *testing.T) *ecdsa.PrivateKey {
	t.Helper()
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	return k
}

func baseClaims() jwt.MapClaims {
	return jwt.MapClaims{
		"iss":   issuer,
		"aud":   audience,
		"sub":   "109876543210987654321",
		"iat":   now.Add(-time.Minute).Unix(),
		"exp":   now.Add(14 * time.Minute).Unix(),
		"jti":   "abc",
		"name":  "Ada",
		"email": "ada@example.com",
	}
}

func sign(t *testing.T, method jwt.SigningMethod, kid string, key any, claims jwt.MapClaims) string {
	t.Helper()
	tok := jwt.NewWithClaims(method, claims)
	if kid != "" {
		tok.Header["kid"] = kid
	}
	s, err := tok.SignedString(key)
	require.NoError(t, err)
	return s
}

type clock struct{ t time.Time }

func (c *clock) Now() time.Time { return c.t }

func newVerifier(t *testing.T, srv *jwksServer) (*auth.Verifier, *clock) {
	t.Helper()
	clk := &clock{t: now}
	v := auth.NewVerifier(auth.Config{
		Issuer:   issuer,
		Audience: audience,
		JWKSURL:  srv.URL,
		Now:      clk.Now,
	})
	return v, clk
}

func TestVerify_ValidToken(t *testing.T) {
	k := genKey(t)
	srv := newJWKSServer(t, map[string]*ecdsa.PublicKey{"k1": &k.PublicKey})
	v, _ := newVerifier(t, srv)

	uid, err := v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "k1", k, baseClaims()))
	require.NoError(t, err)
	assert.Equal(t, "109876543210987654321", uid)
}

func TestVerify_AudienceAsArray(t *testing.T) {
	k := genKey(t)
	srv := newJWKSServer(t, map[string]*ecdsa.PublicKey{"k1": &k.PublicKey})
	v, _ := newVerifier(t, srv)

	c := baseClaims()
	c["aud"] = []string{"otra", audience}
	_, err := v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "k1", k, c))
	require.NoError(t, err)
}

func TestVerify_Rejections(t *testing.T) {
	k := genKey(t)
	other := genKey(t)
	srv := newJWKSServer(t, map[string]*ecdsa.PublicKey{"k1": &k.PublicKey})
	v, _ := newVerifier(t, srv)

	mutate := func(f func(jwt.MapClaims)) string {
		c := baseClaims()
		f(c)
		return sign(t, jwt.SigningMethodES256, "k1", k, c)
	}
	unsigned := func() string {
		b64 := func(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }
		payload, _ := json.Marshal(baseClaims())
		return b64(`{"alg":"none","typ":"JWT","kid":"k1"}`) + "." + b64(string(payload)) + "."
	}
	rsaKey, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)

	hmacWithPublicKey := func() string {
		// Ataque de confusión de algoritmo: HS256 firmado con la clave pública
		// publicada como secreto.
		xb := k.X.FillBytes(make([]byte, 32))
		return sign(t, jwt.SigningMethodHS256, "k1", xb, baseClaims())
	}

	cases := map[string]string{
		"vacío":                       "",
		"no es un JWT":                "no-es-un-jwt",
		"expirado":                    mutate(func(c jwt.MapClaims) { c["exp"] = now.Add(-time.Hour).Unix() }),
		"sin exp":                     mutate(func(c jwt.MapClaims) { delete(c, "exp") }),
		"nbf futuro":                  mutate(func(c jwt.MapClaims) { c["nbf"] = now.Add(time.Hour).Unix() }),
		"iat futuro":                  mutate(func(c jwt.MapClaims) { c["iat"] = now.Add(time.Hour).Unix() }),
		"alg none":                    unsigned(),
		"alg HS256 con clave pública": hmacWithPublicKey(),
		"alg RS256":                   sign(t, jwt.SigningMethodRS256, "k1", rsaKey, baseClaims()),
		"alg ES384":                   sign(t, jwt.SigningMethodES384, "k1", mustP384(t), baseClaims()),
		"firma de otra clave":         sign(t, jwt.SigningMethodES256, "k1", other, baseClaims()),
		"iss distinto":                mutate(func(c jwt.MapClaims) { c["iss"] = "https://evil.example.com" }),
		"iss con barra final":         mutate(func(c jwt.MapClaims) { c["iss"] = issuer + "/" }),
		"sin iss":                     mutate(func(c jwt.MapClaims) { delete(c, "iss") }),
		"aud distinto":                mutate(func(c jwt.MapClaims) { c["aud"] = "todo-list-api-prod" }),
		"sin aud":                     mutate(func(c jwt.MapClaims) { delete(c, "aud") }),
		"sin sub":                     mutate(func(c jwt.MapClaims) { delete(c, "sub") }),
		"sub vacío":                   mutate(func(c jwt.MapClaims) { c["sub"] = "" }),
		"sub solo espacios":           mutate(func(c jwt.MapClaims) { c["sub"] = "  " }),
		"sub no es cadena":            mutate(func(c jwt.MapClaims) { c["sub"] = 42 }),
		"sub con barra (path)":        mutate(func(c jwt.MapClaims) { c["sub"] = "u1/tasks/x" }),
		"sub reservado":               mutate(func(c jwt.MapClaims) { c["sub"] = ".." }),
		"sin kid":                     sign(t, jwt.SigningMethodES256, "", k, baseClaims()),
		"kid desconocido":             sign(t, jwt.SigningMethodES256, "otro", k, baseClaims()),
		"token enorme":                strings.Repeat("a", 20_000),
	}
	for name, raw := range cases {
		t.Run(name, func(t *testing.T) {
			uid, err := v.Verify(t.Context(), raw)
			assert.Error(t, err)
			assert.Empty(t, uid)
		})
	}
}

func mustP384(t *testing.T) *ecdsa.PrivateKey {
	t.Helper()
	k, err := ecdsa.GenerateKey(elliptic.P384(), rand.Reader)
	require.NoError(t, err)
	return k
}

func TestVerify_Leeway(t *testing.T) {
	k := genKey(t)
	srv := newJWKSServer(t, map[string]*ecdsa.PublicKey{"k1": &k.PublicKey})
	v, _ := newVerifier(t, srv)

	c := baseClaims()
	c["exp"] = now.Add(-10 * time.Second).Unix() // dentro de la tolerancia
	_, err := v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "k1", k, c))
	assert.NoError(t, err, "expirado hace 10 s está dentro de la tolerancia de 30 s")

	c["exp"] = now.Add(-2 * time.Minute).Unix()
	_, err = v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "k1", k, c))
	assert.Error(t, err)

	c = baseClaims()
	c["nbf"] = now.Add(10 * time.Second).Unix()
	_, err = v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "k1", k, c))
	assert.NoError(t, err, "nbf 10 s en el futuro está dentro de la tolerancia")
}

func TestJWKSCache(t *testing.T) {
	k := genKey(t)
	srv := newJWKSServer(t, map[string]*ecdsa.PublicKey{"k1": &k.PublicKey})
	v, clk := newVerifier(t, srv)
	tok := sign(t, jwt.SigningMethodES256, "k1", k, baseClaims())

	for range 3 {
		_, err := v.Verify(t.Context(), tok)
		require.NoError(t, err)
	}
	assert.EqualValues(t, 1, srv.hits.Load(), "el JWKS se cachea")

	clk.t = clk.t.Add(6 * time.Minute) // pasa el TTL de 5 min
	c := baseClaims()
	c["exp"] = clk.t.Add(time.Minute).Unix()
	c["iat"] = clk.t.Add(-time.Minute).Unix()
	_, err := v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "k1", k, c))
	require.NoError(t, err)
	assert.EqualValues(t, 2, srv.hits.Load(), "caducada la caché se relee")
}

func TestJWKSRotationByKid(t *testing.T) {
	oldKey, newKey := genKey(t), genKey(t)
	srv := newJWKSServer(t, map[string]*ecdsa.PublicKey{"old": &oldKey.PublicKey})
	v, clk := newVerifier(t, srv)

	_, err := v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "old", oldKey, baseClaims()))
	require.NoError(t, err)

	// El gateway rota: publica la nueva y conserva la anterior.
	srv.setKeys(map[string]*ecdsa.PublicKey{"old": &oldKey.PublicKey, "new": &newKey.PublicKey})
	newTok := sign(t, jwt.SigningMethodES256, "new", newKey, baseClaims())

	// Aún dentro del intervalo mínimo de relectura: kid desconocido no relee.
	clk.t = clk.t.Add(10 * time.Second)
	_, err = v.Verify(t.Context(), newTok)
	assert.Error(t, err, "no se relee más de una vez por minuto")
	assert.EqualValues(t, 1, srv.hits.Load())

	// Pasado el intervalo, el kid desconocido dispara la relectura.
	clk.t = clk.t.Add(time.Minute)
	c := baseClaims()
	c["iat"], c["exp"] = clk.t.Add(-time.Minute).Unix(), clk.t.Add(5*time.Minute).Unix()
	uid, err := v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "new", newKey, c))
	require.NoError(t, err)
	assert.NotEmpty(t, uid)
	assert.EqualValues(t, 2, srv.hits.Load())

	// La clave anterior sigue siendo válida mientras esté publicada.
	_, err = v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "old", oldKey, c))
	assert.NoError(t, err)
}

func TestUnknownKidFloodDoesNotHammerGateway(t *testing.T) {
	k := genKey(t)
	srv := newJWKSServer(t, map[string]*ecdsa.PublicKey{"k1": &k.PublicKey})
	v, _ := newVerifier(t, srv)

	for i := range 20 {
		_, err := v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "x"+string(rune('a'+i)), k, baseClaims()))
		assert.Error(t, err)
	}
	assert.LessOrEqual(t, srv.hits.Load(), int32(1))
}

func TestJWKSUnavailable(t *testing.T) {
	k := genKey(t)

	t.Run("sin claves previas el token se rechaza", func(t *testing.T) {
		srv := newJWKSServer(t, map[string]*ecdsa.PublicKey{"k1": &k.PublicKey})
		srv.setStatus(http.StatusInternalServerError)
		v, _ := newVerifier(t, srv)
		_, err := v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "k1", k, baseClaims()))
		assert.Error(t, err)
	})

	t.Run("con claves previas se usan aunque el gateway falle", func(t *testing.T) {
		srv := newJWKSServer(t, map[string]*ecdsa.PublicKey{"k1": &k.PublicKey})
		v, clk := newVerifier(t, srv)
		_, err := v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "k1", k, baseClaims()))
		require.NoError(t, err)

		srv.setStatus(http.StatusBadGateway)
		clk.t = clk.t.Add(10 * time.Minute)
		c := baseClaims()
		c["iat"], c["exp"] = clk.t.Add(-time.Minute).Unix(), clk.t.Add(5*time.Minute).Unix()
		_, err = v.Verify(t.Context(), sign(t, jwt.SigningMethodES256, "k1", k, c))
		assert.NoError(t, err)
	})
}
