package presence

import (
	"context"
	"sync"

	"thonnas/api-go/internal/thonnas/contracts"
)

const DefaultPresenceKey = "usercount:presence:online"

// Registry tracks online/offline user connections.
type Registry interface {
	Online(ctx context.Context, clientID string) error
	Offline(ctx context.Context, clientID string) error
	Count(ctx context.Context) (int, error)
}

// CacheRegistry tracks presence using the portable ThonnasCache set operations.
type CacheRegistry struct {
	cache contracts.ThonnasCache
	key   string
}

// NewCacheRegistry binds presence tracking to a ThonnasCache set key.
func NewCacheRegistry(cache contracts.ThonnasCache, key string) *CacheRegistry {
	if key == "" {
		key = DefaultPresenceKey
	}
	return &CacheRegistry{cache: cache, key: key}
}

// @usecase PresenceTracking@1.0.0 [d6a3b4c5-8e7f-4a0b-9134-5c6d7e8f9a0b]
// @action online
func (r *CacheRegistry) Online(ctx context.Context, clientID string) error {
	return r.cache.SetAdd(ctx, r.key, clientID)
}

// @usecase PresenceTracking@1.0.0 [d6a3b4c5-8e7f-4a0b-9134-5c6d7e8f9a0b]
// @action offline
func (r *CacheRegistry) Offline(ctx context.Context, clientID string) error {
	return r.cache.SetRemove(ctx, r.key, clientID)
}

func (r *CacheRegistry) Count(ctx context.Context) (int, error) {
	return r.cache.SetCardinality(ctx, r.key)
}

// MemoryRegistry is an in-process registry for tests and local-only runs.
type MemoryRegistry struct {
	mu    sync.RWMutex
	users map[string]struct{}
}

// NewMemoryRegistry creates an empty in-memory registry.
func NewMemoryRegistry() *MemoryRegistry {
	return &MemoryRegistry{users: make(map[string]struct{})}
}

var defaultRegistry Registry = NewMemoryRegistry()

func ensureDefaultRegistry() {
	if defaultRegistry == nil {
		defaultRegistry = NewMemoryRegistry()
	}
}

// SetDefaultRegistry configures the registry used by LWTRegistrar and CurrentCount.
func SetDefaultRegistry(reg Registry) {
	defaultRegistry = reg
}

func (m *MemoryRegistry) Online(_ context.Context, clientID string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.users[clientID] = struct{}{}
	return nil
}

func (m *MemoryRegistry) Offline(_ context.Context, clientID string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.users, clientID)
	return nil
}

func (m *MemoryRegistry) Count(_ context.Context) (int, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return len(m.users), nil
}

// CurrentCount returns the number of currently online users from the active registry.
func CurrentCount(ctx context.Context) (int, error) {
	ensureDefaultRegistry()
	return defaultRegistry.Count(ctx)
}

// DefaultRegistry returns the active registry (for tests).
func DefaultRegistry() Registry {
	ensureDefaultRegistry()
	return defaultRegistry
}

