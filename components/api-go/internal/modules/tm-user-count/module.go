package usercount

import (
	"context"
	"fmt"
	"time"

	"thonnas/api-go/internal/common/logger"
	"thonnas/api-go/internal/config"
	mqtt "thonnas/api-go/internal/modules/tm-mqtt"
	"thonnas/api-go/internal/modules/tm-user-count/presence"
	"thonnas/api-go/internal/thonnas/contracts"
)

// Module represents the user count module
type Module struct {
	subscriber UserCountSubscriber
	logger     *logger.Logger
	config     UserCountConfig
}

// NewModule creates a new user count module
func NewModule(
	mqttClient mqtt.MQTTClient,
	log *logger.Logger,
	cfg *config.Config,
) *Module {
	// Get MQTT config from generated config (usercount depends on MQTT settings)
	mqttCfg := cfg.TmMqtt

	userCountConfig := UserCountConfig{
		MQTTBrokerHost:        mqttCfg.Brokerhost,
		MQTTBrokerPort:        mqttCfg.Brokerport,
		MQTTUsername:          "", // No authentication for now
		MQTTPassword:          "",
		UpdateInterval:        30 * time.Second,
		PublishInterval:       1 * time.Minute,
		EnableDetailedLogging: cfg.Loglevel() == "debug",
	}

	subscriber := NewUserCountSubscriber(mqttClient, log, userCountConfig)

	return &Module{
		subscriber: subscriber,
		logger:     log,
		config:     userCountConfig,
	}
}

// BuildModule builds usercount and registers its MQTT subscriber registrar(s) into the bus
// This keeps cmd/server agnostic of specific wiring.
func BuildModule(log *logger.Logger, cfg *config.Config, cache contracts.ThonnasCache) *Module {
	if cache != nil {
		presence.SetDefaultRegistry(presence.NewCacheRegistry(cache, presence.DefaultPresenceKey))
	}

	// Get MQTT config from generated config
	mqttCfg := cfg.TmMqtt

	// Build registrar and register into mqtt.DefaultBus
	registrar := NewLWTRegistrar(mqttCfg.Statustopic)
	mqtt.DefaultBus.Register(registrar)

	userCountConfig := UserCountConfig{
		MQTTBrokerHost:        mqttCfg.Brokerhost,
		MQTTBrokerPort:        mqttCfg.Brokerport,
		MQTTUsername:          "",
		MQTTPassword:          "",
		UpdateInterval:        30 * time.Second,
		PublishInterval:       1 * time.Minute,
		EnableDetailedLogging: cfg.Loglevel() == "debug",
	}

	// Return a lightweight module (subscriber will be initialized later via NewModule in existing flow)
	// Keeping compatibility: no-op starter unless explicitly wired
	return &Module{
		logger: log,
		config: userCountConfig,
	}
}

// Start starts the user count module
func (m *Module) Start(ctx context.Context) error {
	m.logger.Info("Starting User Count Module")

	err := m.subscriber.Start(ctx)
	if err != nil {
		return fmt.Errorf("failed to start user count subscriber: %w", err)
	}

	m.logger.Info("User Count Module started successfully")
	return nil
}

// Stop stops the user count module
func (m *Module) Stop() error {
	m.logger.Info("Stopping User Count Module")

	err := m.subscriber.Stop()
	if err != nil {
		m.logger.WithFields(map[string]interface{}{
			"error": err.Error(),
		}).Error("Failed to stop user count subscriber")
		return err
	}

	m.logger.Info("User Count Module stopped")
	return nil
}

// GetSubscriber returns the user count subscriber
func (m *Module) GetSubscriber() UserCountSubscriber {
	return m.subscriber
}

// GetCurrentCounts returns the current user counts
func (m *Module) GetCurrentCounts() UserCounts {
	return m.subscriber.GetCurrentCounts()
}

// SubscribeToCounts subscribes to count change notifications
func (m *Module) SubscribeToCounts() <-chan UserCounts {
	return m.subscriber.SubscribeToCounts()
}

// UnsubscribeFromCounts unsubscribes from count change notifications
func (m *Module) UnsubscribeFromCounts() {
	m.subscriber.UnsubscribeFromCounts()
}

