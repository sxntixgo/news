// Command news-api is the Go port of the Flask web server (): the JSON API, the sign-in
// pages, /health and SSO. See docs/plans/2026-12-06-go-api-plan.md.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata"

	gkhealth "github.com/sxntixgo/gokit/healthcheck"
	"github.com/sxntixgo/news/worker-go/internal/config"
	"github.com/sxntixgo/news/worker-go/internal/daylight"
	"github.com/sxntixgo/news/worker-go/internal/db"
	"github.com/sxntixgo/news/worker-go/internal/migrate"
	"github.com/sxntixgo/news/worker-go/internal/web"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "-healthcheck" {
		os.Exit(healthcheck())
	}
	// `news-api migrate` upgrades the database to head and exits; compose will run
	// it as a one-shot service before web/worker start. It dispatches ahead of
	// everything (and needs only DATABASE_URL, not the API's full config) because
	// migrations belong while nothing else is touching the schema — the server
	// itself never self-migrates on startup.
	if len(os.Args) > 1 && os.Args[1] == "migrate" {
		if err := migrate.UpFromURL(context.Background(), os.Getenv("DATABASE_URL")); err != nil {
			fmt.Fprintln(os.Stderr, "news-api:", err)
			os.Exit(1)
		}
		return
	}
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "news-api:", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.FromEnv()
	if err != nil {
		return err
	}
	log := config.NewLogger(cfg.LogFormat, os.Stderr)
	slog.SetDefault(log)
	secret := os.Getenv("APP_SECRET")
	if secret == "" {
		secret = os.Getenv("FLASK_SECRET_KEY") // the old name, until a deployed .env is renamed
	}
	if secret == "" {
		secret = "dev-secret-change-me" // the Flask default, so a dev setup behaves the same
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "5000"
	}
	host := os.Getenv("HOST")
	if host == "" {
		host = "0.0.0.0"
	}
	staticDir := os.Getenv("STATIC_DIR")
	if staticDir == "" {
		staticDir = "static"
	}
	webDir := os.Getenv("WEB_DIR") // built SPA (web/dist); empty = no SPA served, today's behaviour

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	database, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer database.Close()

	s := web.New(database.Pool(), secret, log)
	s.OllamaEnv = cfg.OllamaHost
	s.LLMTimeout = time.Duration(cfg.OllamaTimeout) * time.Second
	s.Cfg = &cfg
	s.WebDir = webDir
	web.StartMaintenance(ctx, database.Pool()) // hourly sweep of expired sessions and old audit events

	srv := &http.Server{Addr: host + ":" + port, Handler: daylight.News.Pages(s.Handler(staticDir)),
		ReadHeaderTimeout: 10 * time.Second, WriteTimeout: 130 * time.Second}
	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	log.Info("news-api listening", "addr", srv.Addr)
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	shut, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := srv.Shutdown(shut); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// healthcheck is the container healthcheck: GET /health on this host's port, 0 when it answers
// 200. /health is 503 when ingestion is stale, which marks the container unhealthy as before.
func healthcheck() int {
	port := os.Getenv("PORT")
	if port == "" {
		port = "5000"
	}
	return gkhealth.Probe("http://127.0.0.1:"+port+"/health", "", 8*time.Second, os.Stderr)
}
