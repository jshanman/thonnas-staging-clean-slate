package usercount

import (
    "encoding/json"
    "testing"
    "time"

	"thonnas/api-go/internal/modules/tm-user-count/presence"
	mqtt "thonnas/api-go/internal/modules/tm-mqtt"
)

// mockClient implements MQTTClient for tests
type mockClient struct {
    subs []struct{ topic string; qos byte; handler mqtt.MessageHandler }
}

func (m *mockClient) Publish(topic string, qos byte, retained bool, payload interface{}) error { return nil }
func (m *mockClient) Subscribe(topic string, qos byte, handler mqtt.MessageHandler) error {
    m.subs = append(m.subs, struct{ topic string; qos byte; handler mqtt.MessageHandler }{topic, qos, handler})
    return nil
}
func (m *mockClient) Unsubscribe(topic string) error { return nil }
func (m *mockClient) IsConnected() bool { return true }
func (m *mockClient) Close() {}

func TestLWTRegistrar_RegistersAndHandlesOnlineOffline(t *testing.T) {
    // Ensure clean default registry
    presence.SetDefaultRegistry(presence.NewMemoryRegistry())
    mqtt.DefaultBus = mqtt.NewRegistrationBus()

    reg := NewLWTRegistrar("status/user/+/+")
    mc := &mockClient{}

    if err := reg.Register(mc); err != nil {
        t.Fatalf("register error: %v", err)
    }

    // Commit bus to attach staged handler
    if err := mqtt.DefaultBus.Commit(mc); err != nil {
        t.Fatalf("commit error: %v", err)
    }

    if len(mc.subs) != 1 {
        t.Fatalf("expected 1 subscription, got %d", len(mc.subs))
    }

    h := mc.subs[0].handler
    // Simulate online
    status := mqtt.ClientStatus{Status: "online", LastSeen: time.Now().UTC().Format(time.RFC3339)}
    b, _ := json.Marshal(status)
    h("status/user/web/user-web-abc-123", b)

    // Simulate offline
    status.Status = "offline"
    b, _ = json.Marshal(status)
    h("status/user/web/user-web-abc-123", b)

    // No panics indicate handler path works; further assertion on internal registry size
    n, _ := presence.DefaultRegistry().Count(nil)
    if n != 0 {
        t.Fatalf("expected 0 users after offline, got %d", n)
    }
}



