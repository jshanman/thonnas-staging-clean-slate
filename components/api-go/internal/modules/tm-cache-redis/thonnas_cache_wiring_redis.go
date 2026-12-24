package cacheredis

import (
	"fmt"

	"thonnas/api-go/internal/common/logger"
	thonnascache "thonnas/api-go/internal/common/thonnas/cache"
)

func init() {
	// @intent Installer-owned wiring — same export semantics as api-nest thonnas-cache.wiring.redis.ts
	thonnascache.CacheProviderBuild = buildCacheProviderForThonnas
}

func buildCacheProviderForThonnas(log *logger.Logger, cfg *thonnascache.CacheConfig) (thonnascache.CacheProvider, error) {
	// @intent A deploy target that injects the portable cache contract wants Redis, even when
	// this module's local defaults (enabled=false, provider=noop) were never overridden
	if portableCacheInjected(osGetenv) {
		log.Info("Portable THONNAS_CACHE_* injected; using Redis cache provider")
		return NewRedisCacheProvider(cfg, log)
	}
	if !cfg.Enabled {
		log.Info("Cache disabled, using no-op provider")
		return thonnascache.NewNoOpCacheProvider(), nil
	}

	switch cfg.Provider {
	case "redis":
		log.WithFields(map[string]interface{}{
			"host": cfg.Host,
			"port": cfg.Port,
		}).Info("Initializing Redis cache provider")
		return NewRedisCacheProvider(cfg, log)

	case "noop", "disabled", "":
		log.Info("Using no-op cache provider")
		return thonnascache.NewNoOpCacheProvider(), nil

	default:
		return nil, fmt.Errorf("unknown cache provider: %s (supported: redis, noop)", cfg.Provider)
	}
}

