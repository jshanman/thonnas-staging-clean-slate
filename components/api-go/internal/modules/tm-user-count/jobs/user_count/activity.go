package user_count

import (
	"context"
	"fmt"
	"time"

	"thonnas/api-go/internal/common/logger"
	"thonnas/api-go/internal/config"
	mqtt "thonnas/api-go/internal/modules/tm-mqtt"
	"thonnas/api-go/internal/modules/tm-user-count/presence"

	"github.com/patrickmn/go-cache"
)

// UserCountActivity handles counting user connections across services
type UserCountActivity struct {
	mqttClient      mqtt.MQTTClient
	mosquittoClient MosquittoClient
	cache           *cache.Cache
	config          *UserCountConfig
	logger          *logger.Logger
}

// UserCountState represents the stored state for change detection
type UserCountState struct {
	UserCount       int       `json:"user_count"`
	LastPublishTime time.Time `json:"last_publish_time"`
}

// loadPreviousState loads the previous state from cache
func (a *UserCountActivity) loadPreviousState() UserCountState {
	key := "user_count_state"
	if state, found := a.cache.Get(key); found {
		if userState, ok := state.(UserCountState); ok {
			return userState
		}
	}

	// Return zero state if not found
	return UserCountState{}
}

// saveCurrentState saves the current state to cache
func (a *UserCountActivity) saveCurrentState(state UserCountState) {
	key := "user_count_state"
	// Configurable TTL with safe default
	ttl := 24 * time.Hour
	if a.config != nil && a.config.CacheTTL > 0 {
		ttl = a.config.CacheTTL
	}
	a.cache.Set(key, state, ttl)
}

// UserCountConfig holds configuration for the activity
type UserCountConfig struct {
	MQTTTopic string
	// When true, publish on every run (useful for lower env testing); when false, only on change/time window
	PublishEveryRun bool
	// PublishTopic is the MQTT topic to which the aggregate user count is published
	PublishTopic string
	// CacheTTL controls how long we keep the last published state in memory
	CacheTTL time.Duration
}

// NewUserCountActivity creates a new user count activity
func NewUserCountActivity(mqttClient mqtt.MQTTClient, cache *cache.Cache, config *UserCountConfig) *UserCountActivity {
	log := logger.New("user_count_activity", "info")
	return &UserCountActivity{
		mqttClient:      mqttClient,
		mosquittoClient: NewMosquittoClient(log),
		cache:           cache,
		config:          config,
		logger:          log,
	}
}

// NewUserCountActivityWithMosquitto creates a new user count activity with a specific MosquittoClient
func NewUserCountActivityWithMosquitto(mqttClient mqtt.MQTTClient, cache *cache.Cache, mosquittoClient MosquittoClient, config *UserCountConfig) *UserCountActivity {
	log := logger.New("user_count_activity", "info")
	return &UserCountActivity{
		mqttClient:      mqttClient,
		mosquittoClient: mosquittoClient,
		cache:           cache,
		config:          config,
		logger:          log,
	}
}

// UserCountActivityInput represents the input to the activity
type UserCountActivityInput struct{}

// UserCountActivityOutput represents the result of the activity
type UserCountActivityOutput struct {
	UserCount int       `json:"user_count"`
	Timestamp time.Time `json:"timestamp"`
}

// Execute performs the user count activity
func (a *UserCountActivity) Execute(ctx context.Context, input UserCountActivityInput) (*UserCountActivityOutput, error) {
	a.logger.Info("Executing user count activity")

	// Get current user count from the usercount registry (Redis-backed when configured)
	userCount, err := presence.CurrentCount(ctx)
	if err != nil {
		a.logger.WithFields(map[string]interface{}{"error": err.Error()}).Warn("usercount registry count failed; using 0")
		userCount = 0
	}

	// Load previous state from cache
	previousState := a.loadPreviousState()

	a.logger.WithFields(map[string]interface{}{
		"user_count":    userCount,
		"previous_user": previousState.UserCount,
	}).Info("Retrieved current user counts from registry")

	// Check if counts have changed
	countsChanged := userCount != previousState.UserCount

	// Decide whether to publish this run
	timeSinceLastPublish := time.Since(previousState.LastPublishTime)
	shouldPublish := a.config != nil && a.config.PublishEveryRun || countsChanged || timeSinceLastPublish > 5*time.Minute

	if shouldPublish {
		a.logger.WithFields(map[string]interface{}{
			"reason":     "counts_changed",
			"user_count": userCount,
		}).Info("Publishing user count update")

		// Publish the updated counts
		if err := a.publishUserCountEvent(ctx, userCount); err != nil {
			a.logger.WithFields(map[string]interface{}{
				"error": err.Error(),
			}).Error("Failed to publish user count update")
			return nil, fmt.Errorf("failed to publish user count: %w", err)
		}

		// Save current state to cache
		currentState := UserCountState{
			UserCount:       userCount,
			LastPublishTime: time.Now(),
		}
		a.saveCurrentState(currentState)

		a.logger.WithFields(map[string]interface{}{
			"user_count": userCount,
		}).Info("Successfully published user count update")
	} else {
		a.logger.WithFields(map[string]interface{}{
			"reason":                  "no_change",
			"time_since_last_publish": timeSinceLastPublish.String(),
		}).Debug("Skipping publish - no count changes detected")
	}

	// Return the current counts for monitoring
	result := &UserCountActivityOutput{
		UserCount: userCount,
		Timestamp: time.Now(),
	}

	a.logger.WithFields(map[string]interface{}{
		"user_count": result.UserCount,
		"published":  shouldPublish,
		"timestamp":  result.Timestamp,
	}).Info("User count activity completed successfully")

	return result, nil
}

// publishUserCountEvent publishes the user count event to MQTT with retain flag
// The retain flag ensures new subscribers receive the latest count immediately upon connection
func (a *UserCountActivity) publishUserCountEvent(ctx context.Context, userCount int) error {
	event := map[string]interface{}{
		"timestamp":    time.Now().Format(time.RFC3339),
		"user_count":   userCount,
		"source":       "usercount_registry",
		"publish_type": "job_runner",
	}

	// Generate topic name - use config if provided, otherwise use constant
	topic := mqtt.TopicUserCount
	if a.config != nil && a.config.PublishTopic != "" {
		topic = a.config.PublishTopic
	}

	// Publish to MQTT with QoS 1 (at least once delivery) and retain flag
	err := a.mqttClient.Publish(topic, 1, true, event)
	if err != nil {
		return fmt.Errorf("failed to publish to MQTT: %w", err)
	}

	a.logger.WithFields(map[string]interface{}{
		"topic":      topic,
		"user_count": userCount,
	}).Info("Published user count event to MQTT")

	return nil
}

// DefaultUserCountConfig returns a default configuration
// BuildUserCountConfig constructs UserCountConfig from central app config
func BuildUserCountConfig(cfg *config.Config, logger *logger.Logger) *UserCountConfig {
	// Get config from generated config - single source of truth
	mqttCfg := cfg.TmMqtt
	userCountCfg := cfg.TmUserCount

	return &UserCountConfig{
		MQTTTopic:       mqttCfg.Topicprefix,
		PublishEveryRun: userCountCfg.Publisheveryrun,
		PublishTopic:    userCountCfg.Publishtopic,
		CacheTTL:        userCountCfg.Cachettl,
	}
}

