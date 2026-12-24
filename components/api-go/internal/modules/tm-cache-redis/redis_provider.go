package cacheredis

import (
	"context"
	"crypto/tls"
	"fmt"

	redis "github.com/go-redis/redis/v8"

	"thonnas/api-go/internal/common/logger"
	thonnascache "thonnas/api-go/internal/common/thonnas/cache"
	"thonnas/api-go/internal/thonnas/contracts"
)

// RedisCacheProvider implements ThonnasCache using Redis set commands.
type RedisCacheProvider struct {
	client *redis.Client
}

var _ contracts.ThonnasCache = (*RedisCacheProvider)(nil)
var _ thonnascache.CacheProvider = (*RedisCacheProvider)(nil)

// NewRedisCacheProvider connects to Redis using the supplied cache config.
func NewRedisCacheProvider(cfg *thonnascache.CacheConfig, log *logger.Logger) (*RedisCacheProvider, error) {
	target := resolveRedisTarget(cfg, osGetenv)

	addr := fmt.Sprintf("%s:%d", target.Host, target.Port)
	log.WithFields(map[string]interface{}{
		"addr":     addr,
		"provider": cfg.Provider,
		"tls":      target.TLS,
	}).Info("Initializing Redis ThonnasCache provider")

	opts := &redis.Options{
		Addr:            addr,
		Password:        target.Password,
		DB:              0,
		PoolSize:        cfg.PoolSize,
		MinIdleConns:    cfg.MinIdleConns,
		DialTimeout:     cfg.DialTimeout,
		ReadTimeout:     cfg.ReadTimeout,
		WriteTimeout:    cfg.WriteTimeout,
		PoolTimeout:     cfg.PoolTimeout,
		MaxRetries:      cfg.MaxRetries,
		MinRetryBackoff: cfg.MinRetryBackoff,
		MaxRetryBackoff: cfg.MaxRetryBackoff,
	}
	if target.TLS {
		opts.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12, ServerName: target.Host}
	}
	client := redis.NewClient(opts)

	ctx, cancel := context.WithTimeout(context.Background(), cfg.DialTimeout)
	defer cancel()
	if err := client.Ping(ctx).Err(); err != nil {
		_ = client.Close()
		return nil, fmt.Errorf("redis ping failed: %w", err)
	}

	return &RedisCacheProvider{client: client}, nil
}

func (r *RedisCacheProvider) SetAdd(ctx context.Context, key string, member string) error {
	return r.client.SAdd(ctx, key, member).Err()
}

func (r *RedisCacheProvider) SetRemove(ctx context.Context, key string, member string) error {
	return r.client.SRem(ctx, key, member).Err()
}

func (r *RedisCacheProvider) SetCardinality(ctx context.Context, key string) (int, error) {
	n, err := r.client.SCard(ctx, key).Result()
	if err != nil {
		return 0, err
	}
	return int(n), nil
}

func (r *RedisCacheProvider) Close() error {
	if r.client == nil {
		return nil
	}
	return r.client.Close()
}

