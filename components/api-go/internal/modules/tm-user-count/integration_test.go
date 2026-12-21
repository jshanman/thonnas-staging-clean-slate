package usercount

import (
	"encoding/json"
	"testing"
	"time"

	"thonnas/api-go/internal/common/logger"
	"thonnas/api-go/internal/config"
	thonnascache "thonnas/api-go/internal/common/thonnas/cache"
	"thonnas/api-go/internal/modules/tm-user-count/presence"
	mqtt "thonnas/api-go/internal/modules/tm-mqtt"
)

// mockMQTT implements MQTTClient for integration tests
type mockMQTT struct {
	subs []struct {
		topic string
		qos   byte
		h     mqtt.MessageHandler
	}
}

func (m *mockMQTT) Publish(topic string, qos byte, retained bool, payload interface{}) error {
	return nil
}
func (m *mockMQTT) Subscribe(topic string, qos byte, handler mqtt.MessageHandler) error {
	m.subs = append(m.subs, struct {
		topic string
		qos   byte
		h     mqtt.MessageHandler
	}{topic, qos, handler})
	return nil
}
func (m *mockMQTT) Unsubscribe(topic string) error { return nil }
func (m *mockMQTT) IsConnected() bool              { return true }
func (m *mockMQTT) Close()                         {}

func TestIntegration_BuildModule_Commit_OnlineOfflineFlow(t *testing.T) {
	// Reset bus and default registry
	mqtt.DefaultBus = mqtt.NewRegistrationBus()
	presence.SetDefaultRegistry(presence.NewMemoryRegistry())

	log := logger.New("test", "debug")
	cfg := &config.Config{
		TmMqtt: config.TmMqttConfig{
			Statustopic: "status/user/+/+",
		},
	}

	_ = BuildModule(log, cfg, thonnascache.NewNoOpCacheProvider())

	// Create mock client and commit staged subscriptions
	mc := &mockMQTT{}
	if err := mqtt.DefaultBus.Commit(mc); err != nil {
		t.Fatalf("commit error: %v", err)
	}
	if len(mc.subs) != 1 {
		t.Fatalf("expected 1 subscription, got %d", len(mc.subs))
	}
	h := mc.subs[0].h

	// Simulate two users online
	status := mqtt.ClientStatus{Status: "online", LastSeen: time.Now().UTC().Format(time.RFC3339)}
	b, _ := json.Marshal(status)
	h("status/user/web/user-web-A", b)
	h("status/user/mobile/user-mobile-B", b)

	// Verify count is 2
	if n, _ := presence.DefaultRegistry().Count(nil); n != 2 {
		t.Fatalf("expected 2 online, got %d", n)
	}

	// Simulate one offline
	status.Status = "offline"
	b, _ = json.Marshal(status)
	h("status/user/web/user-web-A", b)
	if n, _ := presence.DefaultRegistry().Count(nil); n != 1 {
		t.Fatalf("expected 1 online, got %d", n)
	}
}

