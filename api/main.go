package main

import (
	"context"
	"log"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"

	"excalibooks/api/internal/cleanup"
	"excalibooks/api/internal/config"
	"excalibooks/api/internal/httpapi"
	"excalibooks/api/internal/storage"
	"excalibooks/api/internal/store"
)

func main() {
	cfg := config.Load()

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("connect postgres: %v", err)
	}
	defer pool.Close()

	if err := pool.Ping(ctx); err != nil {
		log.Fatalf("ping postgres: %v", err)
	}

	st := store.New(pool)
	if err := st.Users.Ensure(ctx, cfg.DefaultUserID); err != nil {
		log.Fatalf("ensure default user: %v", err)
	}

	objectStorage, err := storage.NewS3(ctx, cfg)
	if err != nil {
		log.Fatalf("init storage: %v", err)
	}

	go cleanup.Run(ctx, st, objectStorage, cfg.ImageCleanupInterval, cfg.ImageCleanupGrace)

	server := httpapi.NewServer(httpapi.Deps{
		Store:   st,
		Storage: objectStorage,
		UserID:  cfg.DefaultUserID,
	})

	router := chi.NewRouter()
	router.Use(middleware.RequestID, middleware.RealIP, middleware.Recoverer)
	router.Get("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	})
	router.Route("/api", func(r chi.Router) {
		httpapi.HandlerFromMux(server, r)
	})

	httpServer := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
	}

	log.Printf("listening on %s", httpServer.Addr)
	if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
