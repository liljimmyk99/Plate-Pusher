// Package config loads settings from environment variables.
package config

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode"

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
	// BackupHostDir is BACKUP_HOST_DIR, the backup folder's path on the host,
	// shown to admins with each snapshot. Only an absolute path counts (Compose
	// also accepts a volume name there); empty when not known.
	BackupHostDir string
	// BackupSSHHost is BACKUP_SSH_HOST, the host's SSH name for the scp line.
	BackupSSHHost string
	// BackupGroupGID is BACKUP_GROUP_GID: snapshots readable by that group
	// (folder 0750, files 0640). 0 keeps them 0700/0600.
	BackupGroupGID int
	Version        string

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

var sshHost = regexp.MustCompile(`^([A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9][A-Za-z0-9.-]*$`)

// Version is overridden at build time: -ldflags "-X .../internal/config.Version=...".
var Version = "dev"

// Load reads configuration using getenv (typically os.Getenv). It returns the
// settings with defaults filled in, or an error naming the first invalid
// variable.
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
	if v := getenv("BACKUP_HOST_DIR"); filepath.IsAbs(v) {
		if strings.ContainsFunc(v, unicode.IsControl) {
			return c, fmt.Errorf("invalid BACKUP_HOST_DIR: control characters")
		}
		c.BackupHostDir = filepath.Clean(v)
	}
	if v := getenv("BACKUP_SSH_HOST"); v != "" {
		// Used in a shell line: a host name or user@host, never an option.
		if !sshHost.MatchString(v) {
			return c, fmt.Errorf("invalid BACKUP_SSH_HOST %q: want a host name or user@host", v)
		}
		c.BackupSSHHost = v
	}
	if v := getenv("BACKUP_GROUP_GID"); v != "" {
		g, err := strconv.Atoi(v)
		if err != nil || g < 1 {
			return c, fmt.Errorf("invalid BACKUP_GROUP_GID %q: want a group id above 0", v)
		}
		c.BackupGroupGID = g
	}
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

// parseRule reads v, a rate limit written "requests-per-second/burst" such as
// "20/40". It returns the rule, or an error when a part is missing or not
// above 0.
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
