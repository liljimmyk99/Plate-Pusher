// Command api is the Plate Pusher API server. It only wires packages together.
//
// Subcommands:
//
//	api                     serve (migrates first)
//	api migrate             apply pending migrations and exit
//	api healthcheck         probe the local /healthz (container HEALTHCHECK)
//	api user add|set-password|revoke   account management (no sign-up)
//	api backup now          take a snapshot into BACKUP_DIR now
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
	"github.com/liljimmyk99/plate-pusher/backend/internal/backup"
	"github.com/liljimmyk99/plate-pusher/backend/internal/config"
	apihttp "github.com/liljimmyk99/plate-pusher/backend/internal/http"
	"github.com/liljimmyk99/plate-pusher/backend/internal/logging"
	"github.com/liljimmyk99/plate-pusher/backend/internal/store"
)

// main runs the command and exits with status 1, printing the error to stderr,
// when it fails.
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

// run loads the configuration and dispatches the subcommand named in os.Args
// (none means serve). It returns the subcommand's error, or one for an invalid
// setting or unknown command.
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
	case "backup":
		return backupNow(cfg, os.Args[2:])
	case "", "serve":
		return serve(cfg, log)
	}
	return fmt.Errorf("unknown command %q (want serve, migrate, healthcheck, user or backup)", cmd)
}

// serve migrates the database, then runs the API, the session sweep and the
// nightly backups until SIGINT or SIGTERM, with 10 seconds to finish open
// requests. cfg holds the runtime settings and log gets the server's own
// lines. It returns nil after a clean shutdown, or the error that stopped it
// from starting or listening.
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
	backups := backup.NewService(db, backupSettings(cfg), time.Now, log)
	deps := apihttp.Deps{Version: cfg.Version, DB: db, Data: db, Now: time.Now, Authn: authn, Limits: limits(cfg), Backups: backups}
	go sweepSessions(ctx, store.Sessions{DB: db}, time.Hour, log)
	if backups.Enabled() {
		go backups.Schedule(ctx, backup.NightlyHour)
	} else {
		log.Warn("backups are off: BACKUP_DIR is not set")
	}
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

// backupSettings returns the backup service's settings, taken from cfg.
func backupSettings(cfg config.Config) backup.Settings {
	return backup.Settings{Dir: cfg.BackupDir, HostDir: cfg.BackupHostDir, SSHHost: cfg.BackupSSHHost, GroupGID: cfg.BackupGroupGID}
}

// backupNow is `api backup now`: one manual snapshot into BACKUP_DIR, then the
// usual pruning to the newest 14. Safe while the server runs (WAL). It runs in
// its own process, so it doesn't see a backup the server is running. cfg names
// the database and backup folder, and args must be exactly "now". It prints
// the file written, and returns an error for wrong arguments, when backups are
// off or when the backup fails.
func backupNow(cfg config.Config, args []string) error {
	if len(args) != 1 || args[0] != "now" {
		return errors.New("usage: api backup now")
	}
	if cfg.BackupDir == "" {
		return errors.New("backups are off: set BACKUP_DIR")
	}
	db, err := store.Open(cfg.DBPath)
	if err != nil {
		return err
	}
	defer db.Close()
	s, err := backup.NewService(db, backupSettings(cfg), time.Now, slog.Default()).RunNow(context.Background(), backup.KindManual)
	if err != nil {
		return err
	}
	fmt.Printf("wrote %s (%d bytes)\n", s.Location, s.Size)
	if s.CopyCommand != "" {
		fmt.Println(s.CopyCommand)
	}
	return nil
}

// healthcheck probes the local /healthz; used by the container HEALTHCHECK
// because the distroless image has no wget or curl. port is the API's own
// port. It returns nil on a 200, otherwise an error.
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

// limits returns the default rate limits, with any RATE_LIMIT_* overrides in
// cfg applied only in test mode (APP_TEST_MODE=1), so a production server
// can't have its limits loosened by its environment (docs/security.md).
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

// sweepSessions deletes sessions past their 30-day life. Lookups already
// refuse them; this only keeps the table small. It runs at once and then at
// each interval of every, until ctx is done; sessions is the store to clean
// and log gets the type of any error.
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
