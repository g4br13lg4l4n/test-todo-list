// Package auth verifica los JWT de acceso emitidos por el gateway: ES256 fijo,
// clave pública tomada de su JWKS (con caché y rotación por kid), y validación
// de iss, aud, exp, nbf e iat. El userId sale solo del claim sub.
package auth

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/golang-jwt/jwt/v5"
)

const (
	defaultLeeway     = 30 * time.Second
	defaultCacheTTL   = 5 * time.Minute // el gateway publica max-age=300
	defaultMinRefresh = time.Minute     // relectura máxima por kid desconocido
	defaultMaxStale   = time.Hour       // tope para usar claves si el gateway no responde
	defaultTimeout    = 5 * time.Second // por lectura del JWKS
	maxTokenBytes     = 8 << 10         // un JWT de acceso real pesa <1 KiB
	maxJWKSBytes      = 64 << 10
	maxSubLength      = 255
)

// Config configura el verificador. Issuer y Audience son los valores exactos
// que debe llevar el token (JWT_ISSUER sin barra final y JWT_AUDIENCE).
type Config struct {
	Issuer   string
	Audience string
	JWKSURL  string

	Leeway     time.Duration
	CacheTTL   time.Duration
	MinRefresh time.Duration
	MaxStale   time.Duration
	HTTPClient *http.Client
	Now        func() time.Time
}

// Verifier valida tokens contra el JWKS del gateway. Es seguro para uso
// concurrente.
type Verifier struct {
	cfg    Config
	parser *jwt.Parser

	mu          sync.Mutex
	keys        map[string]*ecdsa.PublicKey
	fetchedAt   time.Time // última lectura correcta
	attemptedAt time.Time // último intento, correcto o no
}

func NewVerifier(cfg Config) *Verifier {
	if cfg.Leeway == 0 {
		cfg.Leeway = defaultLeeway
	}
	if cfg.CacheTTL == 0 {
		cfg.CacheTTL = defaultCacheTTL
	}
	if cfg.MinRefresh == 0 {
		cfg.MinRefresh = defaultMinRefresh
	}
	if cfg.MaxStale == 0 {
		cfg.MaxStale = defaultMaxStale
	}
	if cfg.HTTPClient == nil {
		cfg.HTTPClient = &http.Client{Timeout: defaultTimeout}
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	return &Verifier{
		cfg: cfg,
		parser: jwt.NewParser(
			jwt.WithValidMethods([]string{jwt.SigningMethodES256.Alg()}),
			jwt.WithIssuer(cfg.Issuer),
			jwt.WithAudience(cfg.Audience),
			jwt.WithLeeway(cfg.Leeway),
			jwt.WithExpirationRequired(),
			jwt.WithIssuedAt(),
			jwt.WithTimeFunc(cfg.Now),
		),
	}
}

// Verify valida el token y devuelve el userId (claim sub).
func (v *Verifier) Verify(ctx context.Context, raw string) (string, error) {
	if raw == "" || len(raw) > maxTokenBytes {
		return "", errors.New("token ausente o de tamaño inválido")
	}
	claims := &jwt.RegisteredClaims{}
	_, err := v.parser.ParseWithClaims(raw, claims, func(t *jwt.Token) (any, error) {
		kid, _ := t.Header["kid"].(string)
		if kid == "" {
			return nil, errors.New("falta kid en la cabecera")
		}
		return v.keyFor(ctx, kid)
	})
	if err != nil {
		return "", fmt.Errorf("token inválido: %w", err)
	}
	if !validSubject(claims.Subject) {
		return "", errors.New("sub ausente o inválido")
	}
	return claims.Subject, nil
}

// validSubject exige un sub utilizable como id de documento de Firestore:
// nunca debe poder alterar la ruta users/{sub}/tasks.
func validSubject(s string) bool {
	if s == "" || len(s) > maxSubLength || !utf8.ValidString(s) || strings.TrimSpace(s) != s {
		return false
	}
	if s == "." || s == ".." || (strings.HasPrefix(s, "__") && strings.HasSuffix(s, "__")) {
		return false
	}
	for _, r := range s {
		if r == '/' || unicode.IsControl(r) {
			return false
		}
	}
	return true
}

func (v *Verifier) keyFor(ctx context.Context, kid string) (*ecdsa.PublicKey, error) {
	v.mu.Lock()
	defer v.mu.Unlock()

	now := v.cfg.Now()
	if v.keys != nil && now.Sub(v.fetchedAt) < v.cfg.CacheTTL {
		if k, ok := v.keys[kid]; ok {
			return k, nil
		}
	}

	// Caché vacía o vencida, o kid desconocido (posible rotación): se relee el
	// JWKS, como mucho una vez por MinRefresh para que un atacante no pueda
	// forzar una lectura por petición con kids inventados.
	if v.attemptedAt.IsZero() || now.Sub(v.attemptedAt) >= v.cfg.MinRefresh {
		v.attemptedAt = now
		keys, err := v.fetch(ctx)
		if err == nil {
			v.keys, v.fetchedAt = keys, now
		} else if !v.usable(now) {
			return nil, fmt.Errorf("no se pudo obtener el JWKS: %w", err)
		}
	}

	// Si el gateway no responde se siguen usando las claves previas hasta MaxStale.
	if v.usable(now) {
		if k, ok := v.keys[kid]; ok {
			return k, nil
		}
	}
	return nil, errors.New("kid desconocido")
}

func (v *Verifier) usable(now time.Time) bool {
	return v.keys != nil && now.Sub(v.fetchedAt) <= v.cfg.MaxStale
}

type jwk struct {
	Kty string `json:"kty"`
	Crv string `json:"crv"`
	Kid string `json:"kid"`
	Use string `json:"use"`
	Alg string `json:"alg"`
	X   string `json:"x"`
	Y   string `json:"y"`
}

func (v *Verifier) fetch(ctx context.Context) (map[string]*ecdsa.PublicKey, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.cfg.JWKSURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := v.cfg.HTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("el JWKS respondió %d", resp.StatusCode)
	}
	var doc struct {
		Keys []jwk `json:"keys"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxJWKSBytes)).Decode(&doc); err != nil {
		return nil, fmt.Errorf("JWKS ilegible: %w", err)
	}
	keys := make(map[string]*ecdsa.PublicKey, len(doc.Keys))
	for _, k := range doc.Keys {
		if pub, ok := k.publicKey(); ok {
			keys[k.Kid] = pub
		}
	}
	if len(keys) == 0 {
		return nil, errors.New("el JWKS no contiene claves ES256 válidas")
	}
	return keys, nil
}

// publicKey convierte la JWK en clave ECDSA P-256; ignora cualquier otra.
func (k jwk) publicKey() (*ecdsa.PublicKey, bool) {
	if k.Kid == "" || k.Kty != "EC" || k.Crv != "P-256" ||
		(k.Use != "" && k.Use != "sig") || (k.Alg != "" && k.Alg != "ES256") {
		return nil, false
	}
	x, errX := base64.RawURLEncoding.DecodeString(k.X)
	y, errY := base64.RawURLEncoding.DecodeString(k.Y)
	if errX != nil || errY != nil || len(x) != 32 || len(y) != 32 {
		return nil, false
	}
	point := append([]byte{0x04}, append(x, y...)...)
	pub, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), point)
	if err != nil {
		return nil, false
	}
	return pub, true
}
