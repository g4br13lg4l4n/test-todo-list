package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
)

// TokenVerifier valida un JWT y devuelve el userId (claim sub).
type TokenVerifier interface {
	Verify(ctx context.Context, rawToken string) (userID string, err error)
}

type ctxKey struct{}

// userID es el sub del JWT verificado; el middleware garantiza que existe en
// toda ruta. Es la única fuente de userId: nunca body, query ni path.
func userID(ctx context.Context) string {
	id, _ := ctx.Value(ctxKey{}).(string)
	return id
}

// authenticate verifica el JWT en cada petición, sin excepciones.
//
// Patrón de diseño: Decorator (middleware) — envuelve un http.Handler y le añade la
// autenticación: corta con 401 o pasa el userId verificado por el contexto.
func authenticate(v TokenVerifier, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token, ok := bearerToken(r.Header.Get("Authorization"))
		if !ok {
			writeUnauthorized(w, "falta el token Bearer")
			return
		}
		uid, err := v.Verify(r.Context(), token)
		if err != nil || uid == "" {
			writeUnauthorized(w, "token inválido o expirado")
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, uid)))
	})
}

// bearerToken extrae el token de "Authorization: Bearer <token>" (esquema sin
// distinguir mayúsculas, RFC 7235).
func bearerToken(header string) (string, bool) {
	scheme, token, found := strings.Cut(header, " ")
	if !found || !strings.EqualFold(scheme, "Bearer") || token == "" || strings.ContainsAny(token, " \t") {
		return "", false
	}
	return token, true
}

// secureHeaders fija las cabeceras de toda respuesta: nada de lo que devuelve
// el servicio es cacheable ni interpretable como otro tipo. Nunca Set-Cookie.
func secureHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

// recoverer convierte un panic en 500 internal_error sin tumbar el proceso.
func recoverer(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				log.ErrorContext(r.Context(), "panic en el handler", "method", r.Method, "path", r.URL.Path, "panic", rec)
				writeJSON(w, http.StatusInternalServerError, errorBody{Code: codeInternalError, Message: "error interno"})
			}
		}()
		next.ServeHTTP(w, r)
	})
}
