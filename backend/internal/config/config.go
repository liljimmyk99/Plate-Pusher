// Package config loads settings from environment variables.
package config

import (
	"fmt"
	"strconv"
	"strings"

	"github.com/liljimmyk99/plate-pusher/backend/internal/ratelimit"
)

// Config holds runtime settings. Secrets come from the environment only.
type Config struct {
	Port     int
	DBPath   string
	LogLevel string
	// BackupDir is where nightly snapshots go (BACKUP_DIR); empty turns
	// backups off.
	BackupDir string
	Version   string

	// TestMode is APP_TEST_MODE=1, set only by the e2e stack. Any test-only
	// relaxation must require it (docs/security.md).
	TestMode bool

	// RateLimitPerIP and RateLimitPerUser override the API's default rate
	// limits (RATE_LIMIT_PER_IP / RATE_LIMIT_PER_USER, "requests-per-second/burst",
	// e.g. "20/40"). Zero means the default. They apply only in TestMode: the
	// e2e suite raises them because every test reaches the API from one IP.
	RateLimitPerIP   ratelimit.Rule
	RateLimitPerUser ratelimit.Rule
	// RateLimitLogin overrides the per-username sign-in limit (RATE_LIMIT_LOGIN).
	RateLimitLogin ratelimit.Rule
}

// Version is overridden at build time: -ldflags "-X .../internal/config.Version=...".
var Version = "dev"

// Load reads configuration using getenv (typically os.Getenv).
func Load(getenv func(string) string) (Config, error) {
	c := Config{Port: 8080, DBPath: "/data/plate-pusher.db", LogLevel: "info", Version: Version}
	if v := getenv("PORT"); v != "" {
		p, err := strconv.Atoi(v)
		if err != nil || p < 1 || p > 65535 {
			return c, fmt.Errorf("invalid PORT %q", v)
		}
		c.Port = p
	}
	c.TestMode = getenv("APP_TEST_MODE") == "1"
	if v := getenv("DB_PATH"); v != "" {
		c.DBPath = v
	}
	c.BackupDir = getenv("BACKUP_DIR")
	for name, dst := range map[string]*ratelimit.Rule{"RATE_LIMIT_PER_IP": &c.RateLimitPerIP, "RATE_LIMIT_PER_USER": &c.RateLimitPerUser, "RATE_LIMIT_LOGIN": &c.RateLimitLogin} {
		if v := getenv(name); v != "" {
			r, err := parseRule(v)
			if err != nil {
				return c, fmt.Errorf("invalid %s %q: want requests-per-second/burst, e.g. 20/40", name, v)
			}
			*dst = r
		}
	}
	if v := getenv("LOG_LEVEL"); v != "" {
		switch v {
		case "debug", "info", "warn", "error":
			c.LogLevel = v
		default:
			return c, fmt.Errorf("invalid LOG_LEVEL %q", v)
		}
	}
	return c, nil
}

func parseRule(v string) (ratelimit.Rule, error) {
	rate, burst, ok := strings.Cut(v, "/")
	if !ok {
		return ratelimit.Rule{}, fmt.Errorf("no burst")
	}
	r, err := strconv.ParseFloat(rate, 64)
	if err != nil || r <= 0 {
		return ratelimit.Rule{}, fmt.Errorf("bad rate")
	}
	b, err := strconv.Atoi(burst)
	if err != nil || b < 1 {
		return ratelimit.Rule{}, fmt.Errorf("bad burst")
	}
	return ratelimit.Rule{Rate: r, Burst: b}, nil
}
