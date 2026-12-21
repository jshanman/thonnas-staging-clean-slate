package app

import (
	"thonnas/api-go/internal/appmodule"
	tmmqtt "thonnas/api-go/internal/modules/tm-mqtt"
	tmworker "thonnas/api-go/internal/modules/tm-worker-temporal"
	usercount "thonnas/api-go/internal/modules/tm-user-count"
)

// GetModuleMetadata returns all module definitions for the application
// This is the central module registry (like NestJS @Module imports array)
//
// To add a new module:
// 1. Implement the module (often as a published @thonnas package or local package) with app_adapter.go (Build*/Wire*)
// 2. Add the module entry to this list with correct Imports for dependency order
//
// The order doesn't matter - dependency resolution is automatic via the Imports field
func GetModuleMetadata() []*ModuleMetadata {
	return []*ModuleMetadata{
		// Health (inlined common/thonnas/health) — no dependencies
		{
			Name:      "health",
			Imports:   []string{},
			BuildFunc: appmodule.BuildHealthModule,
			WireFunc:  appmodule.WireHealthModule,
		},

		// TM MQTT module - no dependencies
		{
			Name:      "mqtt",
			Imports:   []string{},
			BuildFunc: tmmqtt.BuildMQTTModule,
			WireFunc:  tmmqtt.WireMQTTModule,
		},

		// TM Worker Temporal — drains ThonnasWorker jobs after feature modules wire
		{
			Name:      "worker",
			Imports:   []string{},
			WireLast:  true,
			BuildFunc: tmworker.BuildJobRunnerModule,
			WireFunc:  tmworker.WireJobRunnerModule,
		},

		// User count module - depends on MQTT
		{
			Name:      "usercount",
			Imports:   []string{"mqtt"},
			BuildFunc: usercount.BuildUserCountModule,
			WireFunc:  usercount.WireUserCountModule,
		},
	}
}
