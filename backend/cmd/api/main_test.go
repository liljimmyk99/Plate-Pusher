package main

import (
	"testing"

	"github.com/liljimmyk99/plate-pusher/backend/internal/config"
	apihttp "github.com/liljimmyk99/plate-pusher/backend/internal/http"
)

// RATE_LIMIT_* can only loosen the limits in test mode; a production server
// keeps the defaults whatever its environment says (docs/security.md).
func TestRateLimitOverridesNeedTestMode(t *testing.T) {
	env := map[string]string{"RATE_LIMIT_PER_IP": "500/1000", "RATE_LIMIT_PER_USER": "500/1000", "RATE_LIMIT_LOGIN": "500/1000"}
	// load loads the config from env, setting APP_TEST_MODE=1 first when
	// testMode is true, and returns it. A config error fails the test.
	load := func(testMode bool) config.Config {
		if testMode {
			env["APP_TEST_MODE"] = "1"
		}
		cfg, err := config.Load(func(k string) string { return env[k] })
		if err != nil {
			t.Fatal(err)
		}
		return cfg
	}

	if got := *limits(load(false)); got != apihttp.DefaultLimits {
		t.Fatalf("without test mode the overrides applied: %+v", got)
	}
	got := *limits(load(true))
	if got.PerIP.Burst != 1000 || got.PerUser.Burst != 1000 || got.Login.Burst != 1000 {
		t.Fatalf("in test mode the overrides were ignored: %+v", got)
	}
	if got.Lockout != apihttp.DefaultLimits.Lockout || got.Expensive != apihttp.DefaultLimits.Expensive {
		t.Fatalf("test mode changed a limit with no override: %+v", got)
	}
}
