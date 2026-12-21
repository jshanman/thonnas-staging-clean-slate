package cacheredis

import (
	"testing"

	thonnascache "thonnas/api-go/internal/common/thonnas/cache"
)

func envOf(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestResolveRedisTargetPrefersPortableContract(t *testing.T) {
	cfg := &thonnascache.CacheConfig{Host: "localhost", Port: 6379, Password: "cfg"}
	got := resolveRedisTarget(cfg, envOf(map[string]string{
		"THONNAS_CACHE_HOST":        "master.x.use1.cache.amazonaws.com",
		"THONNAS_CACHE_PORT":        "6380",
		"THONNAS_CACHE_PASSWORD":    "token",
		"THONNAS_CACHE_TLS":         "true",
		"CACHE_REDIS_INTERNAL_HOST": "cache-redis",
	}))
	want := redisTarget{Host: "master.x.use1.cache.amazonaws.com", Port: 6380, Password: "token", TLS: true}
	if got != want {
		t.Fatalf("got %+v want %+v", got, want)
	}
}

func TestResolveRedisTargetFallsBackToComponentImportsWithoutTLS(t *testing.T) {
	cfg := &thonnascache.CacheConfig{Host: "localhost", Port: 6379}
	got := resolveRedisTarget(cfg, envOf(map[string]string{
		"CACHE_REDIS_INTERNAL_HOST": "cache-redis",
		"CACHE_REDIS_INTERNAL_PORT": "6379",
	}))
	want := redisTarget{Host: "cache-redis", Port: 6379}
	if got != want {
		t.Fatalf("got %+v want %+v", got, want)
	}
}

func TestPortableCacheInjected(t *testing.T) {
	if portableCacheInjected(envOf(nil)) {
		t.Fatal("expected false without THONNAS_CACHE_HOST")
	}
	if !portableCacheInjected(envOf(map[string]string{"THONNAS_CACHE_HOST": "h"})) {
		t.Fatal("expected true with THONNAS_CACHE_HOST")
	}
}

