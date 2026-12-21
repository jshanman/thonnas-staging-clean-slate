package user_count

import (
	"context"
)

// MosquittoClient interface for querying Mosquitto brokers
type MosquittoClient interface {
	GetConnectionCount(ctx context.Context, brokerAddress string, port int) (int, error)
}

