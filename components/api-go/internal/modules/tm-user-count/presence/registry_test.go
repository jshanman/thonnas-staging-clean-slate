package presence

import (
	"context"
	"testing"

	thonnascache "thonnas/api-go/internal/common/thonnas/cache"
)

func TestCacheRegistry_OnlineOfflineCount(t *testing.T) {
	cache := thonnascache.NewNoOpCacheProvider()
	reg := NewCacheRegistry(cache, "test:presence")
	ctx := context.Background()

	if err := reg.Online(ctx, "user-a"); err != nil {
		t.Fatalf("Online: %v", err)
	}
	if err := reg.Online(ctx, "user-b"); err != nil {
		t.Fatalf("Online: %v", err)
	}

	n, err := reg.Count(ctx)
	if err != nil {
		t.Fatalf("Count: %v", err)
	}
	if n != 2 {
		t.Fatalf("expected 2, got %d", n)
	}

	if err := reg.Offline(ctx, "user-a"); err != nil {
		t.Fatalf("Offline: %v", err)
	}
	n, err = reg.Count(ctx)
	if err != nil {
		t.Fatalf("Count: %v", err)
	}
	if n != 1 {
		t.Fatalf("expected 1, got %d", n)
	}
}

