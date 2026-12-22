package config

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/ratelimit"
)

// env returns a getenv-style lookup over m; a name that isn't in m reads as "".
func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestDefaults(t *testing.T) {
	c, err := Load(env(nil))
	if err != nil || c.Port != 8080 || c.DBPath != "/data/plate-pusher.db" || c.LogLevel != "info" {
		t.Fatalf("got %+v, %v", c, err)
	}
}

func TestOverrides(t *testing.T) {
	c, err := Load(env(map[string]string{"PORT": "9000", "DB_PATH": "/x.db", "LOG_LEVEL": "debug"}))
	if err != nil || c.Port != 9000 || c.DBPath != "/x.db" || c.LogLevel != "debug" {
		t.Fatalf("got %+v, %v", c, err)
	}
}

func TestInvalid(t *testing.T) {
	for _, m := range []map[string]string{{"PORT": "abc"}, {"PORT": "70000"}, {"LOG_LEVEL": "loud"}} {
		if _, err := Load(env(m)); err == nil {
			t.Errorf("expected error for %v", m)
		}
	}
}

func TestRateLimitOverrides(t *testing.T) {
	c, err := Load(env(nil))
	if err != nil || c.RateLimitPerIP != (ratelimit.Rule{}) || c.RateLimitPerUser != (ratelimit.Rule{}) {
		t.Fatalf("defaults: got %+v, %v", c, err)
	}
	c, err = Load(env(map[string]string{"RATE_LIMIT_PER_IP": "200/400", "RATE_LIMIT_PER_USER": "0.5/3", "RATE_LIMIT_LOGIN": "100/200"}))
	if err != nil || c.RateLimitPerIP != (ratelimit.Rule{Rate: 200, Burst: 400}) || c.RateLimitPerUser != (ratelimit.Rule{Rate: 0.5, Burst: 3}) || c.RateLimitLogin != (ratelimit.Rule{Rate: 100, Burst: 200}) {
		t.Fatalf("overrides: got %+v, %v", c, err)
	}
	for _, v := range []string{"20", "x/40", "20/x", "0/40", "20/0", "-1/4"} {
		if _, err := Load(env(map[string]string{"RATE_LIMIT_PER_IP": v})); err == nil {
			t.Errorf("expected an error for %q", v)
		}
	}
}

func TestBackupSettings(t *testing.T) {
	c, err := Load(env(map[string]string{"BACKUP_HOST_DIR": "/srv/pp/backups/", "BACKUP_SSH_HOST": "me@macmini", "BACKUP_GROUP_GID": "1001"}))
	if err != nil || c.BackupHostDir != "/srv/pp/backups" || c.BackupSSHHost != "me@macmini" || c.BackupGroupGID != 1001 {
		t.Fatalf("got %+v, %v", c, err)
	}
	// A Compose volume name is not a host path.
	if c, err := Load(env(map[string]string{"BACKUP_HOST_DIR": "api-backups"})); err != nil || c.BackupHostDir != "" {
		t.Fatalf("volume name: %+v, %v", c, err)
	}
	for _, m := range []map[string]string{
		{"BACKUP_SSH_HOST": "-oProxyCommand=x"}, {"BACKUP_SSH_HOST": "mac mini"}, {"BACKUP_SSH_HOST": "a;b"},
		{"BACKUP_SSH_HOST": "-x@host"}, {"BACKUP_HOST_DIR": "/srv/x\n"}, {"BACKUP_GROUP_GID": "0"}, {"BACKUP_GROUP_GID": "abc"},
	} {
		if _, err := Load(env(m)); err == nil {
			t.Errorf("expected an error for %q", m)
		}
	}
}
