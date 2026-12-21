package cacheredis

import (
	"os"
	"strconv"
	"strings"

	thonnascache "thonnas/api-go/internal/common/thonnas/cache"
)

// redisTarget is the resolved Redis endpoint for this process.
type redisTarget struct {
	Host     string
	Port     int
	Password string
	TLS      bool
}

// portableCacheInjected reports whether the deploy target injected the portable cache contract.
//
// @intent infra-cdk's CacheToEcs wires THONNAS_CACHE_HOST/PORT/PASSWORD/TLS into every consumer
// (same contract api-medusa's resolveRedisUrl reads); when present, Redis is the intended backend
// even though this module's own config defaults to enabled=false/provider=noop for local runs.
func portableCacheInjected(getenv func(string) string) bool {
	return strings.TrimSpace(getenv("THONNAS_CACHE_HOST")) != ""
}

// resolveRedisTarget applies precedence: portable THONNAS_CACHE_* > component imports
// (CACHE_REDIS_INTERNAL_*, CACHE_REDIS_PASSWORD) > generated config.
func resolveRedisTarget(cfg *thonnascache.CacheConfig, getenv func(string) string) redisTarget {
	first := func(keys ...string) string {
		for _, k := range keys {
			if v := strings.TrimSpace(getenv(k)); v != "" {
				return v
			}
		}
		return ""
	}

	t := redisTarget{Host: cfg.Host, Port: cfg.Port, Password: cfg.Password}
	if v := first("THONNAS_CACHE_HOST", "CACHE_REDIS_INTERNAL_HOST"); v != "" {
		t.Host = v
	}
	if v := first("THONNAS_CACHE_PORT", "CACHE_REDIS_INTERNAL_PORT"); v != "" {
		if p, err := strconv.Atoi(v); err == nil {
			t.Port = p
		}
	}
	if v := first("THONNAS_CACHE_PASSWORD", "SECRET__CACHE_REDIS_PASSWORD", "CACHE_REDIS_PASSWORD"); v != "" {
		t.Password = v
	}
	// @intent ElastiCache with in-transit encryption rejects plaintext; honor the injected flag
	t.TLS = getenv("THONNAS_CACHE_TLS") == "true" || strings.HasSuffix(t.Host, ".cache.amazonaws.com")
	return t
}

var osGetenv = os.Getenv

