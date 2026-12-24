package usercount

import (
	"context"
	"encoding/json"
	"strings"

	mqtt "thonnas/api-go/internal/modules/tm-mqtt"
	"thonnas/api-go/internal/modules/tm-user-count/presence"
	"thonnas/api-go/internal/common/logger"
)

// LWTRegistrar implements mqtt.SubscriberRegistrar for user online/offline tracking
// It subscribes to status/{type}/{component}/{clientId} and updates the registry
//
// ⚠️ PRODUCTION READINESS WARNING:
// This is an EXAMPLE implementation for real-time communication demonstration.
// There are known drift risks that must be addressed before production use:
//
// Drift Risk Scenarios:
//  1. ClientId Churn: If a client reconnects with a new clientId (e.g., page refresh,
//     app restart without persistent identity), the old clientId never receives an
//     "offline" message, causing the count to inflate permanently.
//
//  2. Graceful Disconnect Timing: If a client publishes "offline" and immediately
//     disconnects before the PUBACK (QoS1) is acknowledged, the message may be lost
//     and LWT may not fire, leaving the client counted indefinitely.
//
//  3. Broker Restart/Rebalance: During broker restarts or cluster rebalancing,
//     there's a window where clients are connected but no "online" message is
//     resent, and the registrar may have missed earlier messages, leading to
//     under-counting until reconnection.
//
//  4. Network Partition Recovery: After network partitions, clients may reconnect
//     while their previous session is still considered "online" in the registry,
//     causing duplicate counting until cleanup mechanisms run.
//
// Recommended Solutions (before production):
//   - Implement stable clientId persistence (same clientId across reconnects)
//   - Add periodic heartbeat/keepalive with TTL-based expiration (Redis keys with TTL)
//   - Implement reconciliation job that periodically scans active connections
//     and corrects registry drift
//   - Consider using Redis Sorted Sets with timestamps for automatic TTL-based cleanup
//   - Add monitoring/alerting to detect count anomalies
//
// See discussion in: prd/ai-change-summaries/2025-10-30-mqtt-event-patterns-extensibility-review.md
type LWTRegistrar struct{ topic string }

func NewLWTRegistrar(topic string) *LWTRegistrar { return &LWTRegistrar{topic: topic} }

// Register stages subscription via mqtt.DefaultBus so main is agnostic
func (r *LWTRegistrar) Register(client mqtt.MQTTClient) error {
	registerTopic := r.topic
	if registerTopic == "" {
		registerTopic = "$share/lwt-group/status/+/+/+"
	}
	log := logger.New("usercount_registrar", "info")
	// Hot-reload probe: log registrar subscription each start
	log.WithFields(map[string]interface{}{"topic": registerTopic}).Info("LWTRegistrar subscribing to status topics")
	mqtt.DefaultBus.RegisterTopic(registerTopic, 1, mqtt.FuncHandler(func(topic string, payload []byte) error {
		// Expect topic "status/{type}/{component}/{clientId}"
		parts := strings.Split(topic, "/")
		if len(parts) != 4 {
			log.WithFields(map[string]interface{}{"topic": topic}).Debug("Ignoring status topic with unexpected format")
			return nil
		}
		clientType := parts[1]
		component := parts[2]
		clientID := parts[3]

		var status mqtt.ClientStatus
		if err := json.Unmarshal(payload, &status); err != nil {
			log.WithFields(map[string]interface{}{"topic": topic, "error": err.Error()}).Warn("Failed to parse client status payload")
			return nil
		}

		// Only track user-* clients
		if clientType != "user" {
			log.WithFields(map[string]interface{}{"topic": topic, "client_type": clientType}).Debug("Skipping non-user client status")
			return nil
		}

		ctx := context.Background()
		reg := presence.DefaultRegistry()

		log.WithFields(map[string]interface{}{
			"topic":       topic,
			"client_type": clientType,
			"component":   component,
			"client_id":   clientID,
			"status":      status.Status,
		}).Info("Received client status")

		if status.Status == "online" {
			_ = reg.Online(ctx, clientID)
			if count, err := reg.Count(ctx); err == nil {
				log.WithFields(map[string]interface{}{"client_id": clientID, "component": component, "count": count}).Info("Registry updated: online")
			}
		} else if status.Status == "offline" {
			_ = reg.Offline(ctx, clientID)
			if count, err := reg.Count(ctx); err == nil {
				log.WithFields(map[string]interface{}{"client_id": clientID, "component": component, "count": count}).Info("Registry updated: offline")
			}
		} else {
			log.WithFields(map[string]interface{}{"status": status.Status, "client_id": clientID}).Debug("Ignoring unsupported status value")
		}
		return nil
	}))
	return nil
}

func (r *LWTRegistrar) Stop() error { return nil }

