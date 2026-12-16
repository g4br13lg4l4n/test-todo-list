// Package config lee y valida la configuración del servicio desde variables de
// entorno. Nada de lo que contiene es secreto (la clave de firma vive en el
// gateway; Go solo conoce la clave pública vía JWKS).
package config

import (
	"errors"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"
)

// Config es la configuración validada del servicio.
type Config struct {
	Port               string // PORT (por defecto 8080; Cloud Run lo inyecta)
	JWTIssuer          string // JWT_ISSUER: URL pública del gateway, sin barra final
	JWTAudience        string // JWT_AUDIENCE: todo-list-api-{local|qa|prod}
	JWKSURL            string // JWKS_URL (por defecto {JWT_ISSUER}/.well-known/jwks.json)
	FirestoreProjectID string // FIRESTORE_PROJECT_ID (o GOOGLE_CLOUD_PROJECT)
}

// Load valida y devuelve la configuración, informando de todos los problemas a
// la vez. getenv suele ser os.Getenv.
func Load(getenv func(string) string) (Config, error) {
	get := func(k string) string { return strings.TrimSpace(getenv(k)) }
	var errs []error
	fail := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }

	cfg := Config{
		Port:               get("PORT"),
		JWTIssuer:          get("JWT_ISSUER"),
		JWTAudience:        get("JWT_AUDIENCE"),
		JWKSURL:            get("JWKS_URL"),
		FirestoreProjectID: get("FIRESTORE_PROJECT_ID"),
	}
	if cfg.FirestoreProjectID == "" {
		cfg.FirestoreProjectID = get("GOOGLE_CLOUD_PROJECT")
	}

	if cfg.Port == "" {
		cfg.Port = "8080"
	} else if n, err := strconv.Atoi(cfg.Port); err != nil || n < 1 || n > 65535 {
		fail("PORT debe ser un puerto entre 1 y 65535")
	}

	switch {
	case cfg.JWTIssuer == "":
		fail("JWT_ISSUER es obligatorio (URL pública del gateway, sin barra final)")
	case strings.HasSuffix(cfg.JWTIssuer, "/"):
		fail("JWT_ISSUER no debe terminar en barra: debe coincidir exactamente con el claim iss")
	default:
		if err := checkURL(cfg.JWTIssuer, false); err != nil {
			fail("JWT_ISSUER: %v", err)
		} else if cfg.JWKSURL == "" {
			cfg.JWKSURL = cfg.JWTIssuer + "/.well-known/jwks.json"
		}
	}
	if cfg.JWKSURL != "" {
		if err := checkURL(cfg.JWKSURL, true); err != nil {
			fail("JWKS_URL: %v", err)
		}
	}
	if cfg.JWTAudience == "" {
		fail("JWT_AUDIENCE es obligatorio (todo-list-api-local|qa|prod)")
	}
	if cfg.FirestoreProjectID == "" {
		fail("FIRESTORE_PROJECT_ID es obligatorio")
	}

	if len(errs) > 0 {
		return Config{}, errors.Join(errs...)
	}
	return cfg, nil
}

// checkURL exige una URL absoluta http(s) sin fragmento; http solo se admite
// hacia loopback (desarrollo local). La clave pública que valida los tokens
// no puede viajar por una red sin TLS. withQuery permite query (JWKS_URL).
func checkURL(raw string, withQuery bool) error {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return errors.New("debe ser una URL absoluta http(s)")
	}
	if u.Fragment != "" || (!withQuery && u.RawQuery != "") {
		return errors.New("no debe llevar query ni fragmento")
	}
	if u.Scheme == "http" && !isLoopback(u.Hostname()) {
		return errors.New("http solo se admite en localhost; usa https")
	}
	return nil
}

func isLoopback(host string) bool {
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
