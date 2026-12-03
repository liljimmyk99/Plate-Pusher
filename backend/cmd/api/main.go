// Command api is the Plate Pusher API server. It only wires packages together.
//
// Subcommands:
//
//	api                     serve (migrates first)
//	api migrate             apply pending migrations and exit
//	api healthcheck         probe the local /healthz (container HEALTHCHECK)
//	api user add|set-password|revoke   account management (no sign-up)
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/liljimmyk99/plate-pusher/backend/internal/auth"
	"github.com/liljimmyk99/plate-pusher/backend/internal/config"
	apihttp "github.com/liljimmyk99/plate-pusher/backend/internal/http"
	"github.com/liljimmyk99/plate-pusher/backend/internal/logging"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load(os.Getenv)
	if err != nil {
		return err
	}
	cmd := ""
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	if cmd == "healthcheck" {
		return healthcheck(cfg.Port)
	}
	log := logging.New(os.Stdout, cfg.LogLevel)
	// Handlers and middleware log through slog's default, so it must be the
	// redacting JSON logger too.
	slog.SetDefault(log)

	switch cmd {
	case "user":
		return runUser(context.Background(), cfg.DBPath, os.Args[2:], os.Stdin, os.Stdout)
	case "migrate":
		db, err := store.Open(cfg.DBPath)
		if err != nil {
			return err
		}
		defer db.Close()
		return store.Migrate(context.Background(), db)
	case "", "serve":
		return serve(cfg, log)
	}
	return fmt.Errorf("unknown command %q (want serve, migrate, healthcheck or user)", cmd)
}

func serve(cfg config.Config, log *slog.Logger) error {
	db, err := store.Open(cfg.DBPath)
	if err != nil {
		return err
	}
	defer db.Close()
	// Migrations run before the server listens; a failure stops the API.
	if err := store.Migrate(context.Background(), db); err != nil {
		return err
	}
	authn := auth.Middleware(store.Sessions{DB: db})

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	deps := apihttp.Deps{Version: cfg.Version, DB: db, Data: db, Now: time.Now, Authn: authn, Limits: limits(cfg)}
	go sweepSessions(ctx, store.Sessions{DB: db}, time.Hour, log)
	srv := &http.Server{
		Addr:              fmt.Sprintf(":%d", cfg.Port),
		Handler:           apihttp.NewRouter(deps),
		BaseContext:       func(net.Listener) context.Context { return ctx },
		ReadHeaderTimeout: 5 * time.Second,
		// No WriteTimeout: the router sets write deadlines per route.
		ReadTimeout: 2 * time.Minute,
		IdleTimeout: 2 * time.Minute,
		// The standard library's own error lines, without their free text.
		ErrorLog: logging.ServerErrorLog(log),
	}
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(sctx)
	}()

	log.Info("listening", "port", cfg.Port, "version", cfg.Version)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// healthcheck probes the local /healthz; used by the container HEALTHCHECK
// because the distroless image has no wget or curl.
func healthcheck(port int) error {
	c := http.Client{Timeout: 3 * time.Second}
	resp, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/healthz", port))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("healthz returned %d", resp.StatusCode)
	}
	return nil
}

// limits are the default rate limits, with any RATE_LIMIT_* overrides applied
// only in test mode (APP_TEST_MODE=1), so a production server can't have its
// limits loosened by its environment (docs/security.md).
func limits(cfg config.Config) *apihttp.Limits {
	l := apihttp.DefaultLimits
	if !cfg.TestMode {
		return &l
	}
	if cfg.RateLimitPerIP.Rate > 0 {
		l.PerIP = cfg.RateLimitPerIP
	}
	if cfg.RateLimitPerUser.Rate > 0 {
		l.PerUser = cfg.RateLimitPerUser
	}
	if cfg.RateLimitLogin.Rate > 0 {
		l.Login = cfg.RateLimitLogin
	}
	return &l
}

// sweepSessions deletes sessions past their 30-day life. Lookups already refuse
// them; this only keeps the table small.
func sweepSessions(ctx context.Context, sessions store.Sessions, every time.Duration, log *slog.Logger) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		if _, err := sessions.DeleteExpired(ctx); err != nil && ctx.Err() == nil {
			log.Error("session expiry failed", "err_type", fmt.Sprintf("%T", err))
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
