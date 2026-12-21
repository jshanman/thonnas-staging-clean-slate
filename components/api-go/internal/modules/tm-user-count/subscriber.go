package usercount

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"time"

	mqtt "thonnas/api-go/internal/modules/tm-mqtt"
	"thonnas/api-go/internal/common/logger"
)

// UserCountSubscriberImpl implements the UserCountSubscriber interface
type UserCountSubscriberImpl struct {
	mqttClient mqtt.MQTTClient
	logger     *logger.Logger
	config     UserCountConfig

	// Current counts
	currentCounts UserCounts
	countsMutex   sync.RWMutex

	// Subscribers for count change notifications
	subscribers []chan UserCounts
	subMutex    sync.RWMutex

	// Context for graceful shutdown
	ctx    context.Context
	cancel context.CancelFunc

	// Timers
	updateTimer  *time.Timer
	publishTimer *time.Timer
}

// NewUserCountSubscriber creates a new user count subscriber
func NewUserCountSubscriber(
	mqttClient mqtt.MQTTClient,
	log *logger.Logger,
	config UserCountConfig,
) UserCountSubscriber {
	return &UserCountSubscriberImpl{
		mqttClient:  mqttClient,
		logger:      log,
		config:      config,
		subscribers: make([]chan UserCounts, 0),
	}
}

// Start begins monitoring user count changes
func (s *UserCountSubscriberImpl) Start(ctx context.Context) error {
	s.ctx, s.cancel = context.WithCancel(ctx)

	s.logger.Info("Starting User Count Subscriber")

	// Subscribe to MQTT count topics
	err := s.subscribeToMQTTTopics()
	if err != nil {
		return fmt.Errorf("failed to subscribe to MQTT topics: %w", err)
	}

	// Start update timer
	s.startUpdateTimer()

	// Start publish timer
	s.startPublishTimer()

	s.logger.Info("User Count Subscriber started successfully")
	return nil
}

// Stop stops monitoring and cleans up resources
func (s *UserCountSubscriberImpl) Stop() error {
	s.logger.Info("Stopping User Count Subscriber")

	if s.cancel != nil {
		s.cancel()
	}

	// Stop timers
	if s.updateTimer != nil {
		s.updateTimer.Stop()
	}
	if s.publishTimer != nil {
		s.publishTimer.Stop()
	}

	// Close all subscriber channels
	s.subMutex.Lock()
	for _, ch := range s.subscribers {
		close(ch)
	}
	s.subscribers = make([]chan UserCounts, 0)
	s.subMutex.Unlock()

	s.logger.Info("User Count Subscriber stopped")
	return nil
}

// subscribeToMQTTTopics subscribes to relevant MQTT topics
func (s *UserCountSubscriberImpl) subscribeToMQTTTopics() error {
	// Subscribe to user count updates published by the job runner
	// This topic is published by the job runner when counts change
	err := s.mqttClient.Subscribe(mqtt.TopicUserCount, 1, s.handleUserCountMessage)
	if err != nil {
		return fmt.Errorf("failed to subscribe to user count topic: %w", err)
	}

	s.logger.WithFields(map[string]interface{}{
		"topic": mqtt.TopicUserCount,
		"type":  "regular_subscription", // Not shared - all instances should receive count updates
	}).Info("Subscribed to user count updates")
	return nil
}

// handleUserCountMessage processes user count messages from job runner
func (s *UserCountSubscriberImpl) handleUserCountMessage(topic string, payload []byte) {
	var countData struct {
		UserCount int    `json:"user_count"`
		Timestamp string `json:"timestamp"`
		Source    string `json:"source"`
	}

	err := json.Unmarshal(payload, &countData)
	if err != nil {
		s.logger.WithFields(map[string]interface{}{
			"topic": topic,
			"error": err.Error(),
		}).Error("Failed to parse filtered count message")
		return
	}

	// Parse timestamp
	timestamp, err := time.Parse(time.RFC3339, countData.Timestamp)
	if err != nil {
		s.logger.WithFields(map[string]interface{}{
			"timestamp": countData.Timestamp,
			"error":     err.Error(),
		}).Warn("Failed to parse timestamp, using current time")
		timestamp = time.Now()
	}

	// Use user_count as primary, fallback to web_mobile_count for backward compatibility
	userCount := countData.UserCount

	// Update current counts (only user aggregate)
	newCounts := UserCounts{
		Total:     userCount,
		Timestamp: timestamp,
	}

	s.logger.WithFields(map[string]interface{}{
		"topic":      topic,
		"user_count": userCount,
		"source":     countData.Source,
	}).Info("Received user count update from job runner")

	s.updateCounts(newCounts)
}

// handleDetailedCountMessage processes detailed count messages
func (s *UserCountSubscriberImpl) handleDetailedCountMessage(topic string, payload []byte) {
	// Deprecated: detailed count payloads removed; ignore message
	s.logger.WithFields(map[string]interface{}{
		"topic": topic,
	}).Debug("Ignoring detailed count message (deprecated)")
	return
}

// updateCounts updates the current counts and notifies subscribers
func (s *UserCountSubscriberImpl) updateCounts(newCounts UserCounts) {
	s.countsMutex.Lock()
	previousCounts := s.currentCounts
	s.currentCounts = newCounts
	s.countsMutex.Unlock()

	// Check if counts actually changed
	if s.countsChanged(previousCounts, newCounts) {
		s.logger.WithFields(map[string]interface{}{
			"total": newCounts.Total,
		}).Info("User counts updated")

		// Notify subscribers
		s.notifySubscribers(newCounts)
	}
}

// countsChanged checks if the counts have actually changed
func (s *UserCountSubscriberImpl) countsChanged(previous, current UserCounts) bool {
	return previous.Total != current.Total
}

// notifySubscribers notifies all subscribers of count changes
func (s *UserCountSubscriberImpl) notifySubscribers(counts UserCounts) {
	s.subMutex.RLock()
	defer s.subMutex.RUnlock()

	for _, ch := range s.subscribers {
		select {
		case ch <- counts:
		default:
			// Channel is full, skip this subscriber
			s.logger.Warn("Subscriber channel is full, skipping notification")
		}
	}
}

// startUpdateTimer starts the timer for periodic count updates
func (s *UserCountSubscriberImpl) startUpdateTimer() {
	s.updateTimer = time.AfterFunc(s.config.UpdateInterval, func() {
		// Removed periodic pull from LWT handler; rely on published user count events
		newCounts := s.currentCounts

		s.updateCounts(newCounts)

		// Restart timer if not cancelled
		select {
		case <-s.ctx.Done():
			return
		default:
			s.startUpdateTimer()
		}
	})
}

// startPublishTimer starts the timer for publishing count updates
func (s *UserCountSubscriberImpl) startPublishTimer() {
	s.publishTimer = time.AfterFunc(s.config.PublishInterval, func() {
		s.publishCurrentCounts()

		// Restart timer if not cancelled
		select {
		case <-s.ctx.Done():
			return
		default:
			s.startPublishTimer()
		}
	})
}

// publishCurrentCounts publishes the current counts
func (s *UserCountSubscriberImpl) publishCurrentCounts() {
	if !s.mqttClient.IsConnected() {
		s.logger.Warn("Cannot publish counts: MQTT client not connected")
		return
	}

	counts := s.GetCurrentCounts()

	// Publish to user count topic
	err := s.mqttClient.Publish("user/count/current", 1, true, counts)
	if err != nil {
		s.logger.WithFields(map[string]interface{}{
			"error": err.Error(),
		}).Error("Failed to publish current user counts")
	} else {
		s.logger.WithFields(map[string]interface{}{
			"total": counts.Total,
		}).Debug("Published current user counts")
	}
}

// GetCurrentCounts returns the current user counts
func (s *UserCountSubscriberImpl) GetCurrentCounts() UserCounts {
	s.countsMutex.RLock()
	defer s.countsMutex.RUnlock()
	return s.currentCounts
}

// SubscribeToCounts subscribes to count change notifications
func (s *UserCountSubscriberImpl) SubscribeToCounts() <-chan UserCounts {
	ch := make(chan UserCounts, 10) // Buffered channel

	s.subMutex.Lock()
	s.subscribers = append(s.subscribers, ch)
	s.subMutex.Unlock()

	return ch
}

// UnsubscribeFromCounts unsubscribes from count change notifications
func (s *UserCountSubscriberImpl) UnsubscribeFromCounts() {
	// This is a simplified implementation
	// In a production system, you'd want to track individual subscribers
	s.subMutex.Lock()
	for _, ch := range s.subscribers {
		close(ch)
	}
	s.subscribers = make([]chan UserCounts, 0)
	s.subMutex.Unlock()
}

