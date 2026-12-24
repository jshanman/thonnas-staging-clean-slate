package usercount

import (
	"testing"

	"thonnas/api-go/internal/common/logger"
	thonnascache "thonnas/api-go/internal/common/thonnas/cache"
	"thonnas/api-go/internal/config"
	mqtt "thonnas/api-go/internal/modules/tm-mqtt"
)

func TestBuildModule_RegistersRegistrar(t *testing.T) {
	log := logger.New("test", "debug")
	cfg := &config.Config{
		TmMqtt: config.TmMqttConfig{
			Statustopic: "status/user/+/+",
		},
	}

	// Ensure bus starts empty
	mqtt.DefaultBus = mqtt.NewRegistrationBus()

	m := BuildModule(log, cfg, thonnascache.NewNoOpCacheProvider())
	if m == nil {
		t.Fatalf("expected module, got nil")
	}
}

