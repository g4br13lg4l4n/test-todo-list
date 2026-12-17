// Command tasks es el punto de entrada del servicio Tasks: compone los
// adaptadores con los casos de uso (única parte que conoce a todos) y sirve
// el contrato contracts/openapi/tasks.yaml.
//
// Patrón de diseño: Composition Root — único lugar donde se instancian y conectan el
// verificador JWT, el repositorio Firestore y el servicio; el resto solo recibe interfaces.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"cloud.google.com/go/firestore"

	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/adapters/auth"
	fsadapter "github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/adapters/firestore"
	httpapi "github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/adapters/http"
	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/application"
	"github.com/g4br13lg4l4n/test-todo-list/services/tasks/internal/config"
)

type systemClock struct{}

func (systemClock) Now() time.Time { return time.Now() }

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(log); err != nil {
		log.Error("el servicio terminó con error", "error", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	client, err := firestore.NewClient(ctx, cfg.FirestoreProjectID)
	if err != nil {
		return err
	}
	defer client.Close()
	if host := os.Getenv("FIRESTORE_EMULATOR_HOST"); host != "" {
		log.Warn("usando el Firestore Emulator", "host", host)
	}

	verifier := auth.NewVerifier(auth.Config{
		Issuer:   cfg.JWTIssuer,
		Audience: cfg.JWTAudience,
		JWKSURL:  cfg.JWKSURL,
	})
	svc := application.NewService(fsadapter.NewRepository(client), systemClock{})

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           httpapi.NewHandler(svc, verifier, log),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}

	errc := make(chan error, 1)
	go func() {
		log.Info("servicio Tasks escuchando", "addr", srv.Addr, "issuer", cfg.JWTIssuer, "audience", cfg.JWTAudience)
		errc <- srv.ListenAndServe()
	}()

	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
		log.Info("apagando")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	}
}
