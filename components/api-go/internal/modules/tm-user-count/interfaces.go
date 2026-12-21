package usercount

import (
	"context"
	"time"
)

// UserCountSubscriber defines the interface for user count subscribers
type UserCountSubscriber interface {
	// Start begins monitoring user count changes
	Start(ctx context.Context) error
	
	// Stop stops monitoring and cleans up resources
	Stop() error
	
	// GetCurrentCounts returns the current user counts
	GetCurrentCounts() UserCounts
	
	// SubscribeToCounts subscribes to count change notifications
	SubscribeToCounts() <-chan UserCounts
	
	// UnsubscribeFromCounts unsubscribes from count change notifications
	UnsubscribeFromCounts()
}

// UserCounts represents the current user count data
type UserCounts struct {
	WebMobile int       `json:"webMobile"`
	Web       int       `json:"web"`
	Mobile    int       `json:"mobile"`
	Total     int       `json:"total"`
	Timestamp time.Time `json:"timestamp"`
}

// CountChangeEvent represents a user count change event
type CountChangeEvent struct {
	Previous UserCounts `json:"previous"`
	Current  UserCounts `json:"current"`
	Delta    CountDelta `json:"delta"`
}

// CountDelta represents the change in counts
type CountDelta struct {
	WebMobile int `json:"webMobile"`
	Web       int `json:"web"`
	Mobile    int `json:"mobile"`
	Total     int `json:"total"`
}

// UserCountConfig contains configuration for user count monitoring
type UserCountConfig struct {
	// MQTTBrokerHost is the MQTT broker hostname
	MQTTBrokerHost string
	
	// MQTTBrokerPort is the MQTT broker port
	MQTTBrokerPort int
	
	// MQTTUsername for authentication (optional)
	MQTTUsername string
	
	// MQTTPassword for authentication (optional)
	MQTTPassword string
	
	// UpdateInterval is how often to check for count changes
	UpdateInterval time.Duration
	
	// PublishInterval is how often to publish count updates
	PublishInterval time.Duration
	
	// EnableDetailedLogging enables detailed logging of count changes
	EnableDetailedLogging bool
}


