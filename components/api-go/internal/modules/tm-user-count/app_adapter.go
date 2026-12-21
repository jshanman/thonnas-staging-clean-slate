package usercount

import (
	"context"
	"fmt"
	"time"

	"thonnas/api-go/internal/appmodule"
	"thonnas/api-go/internal/common/logger"
	"thonnas/api-go/internal/config"
	mqtt "thonnas/api-go/internal/modules/tm-mqtt"
	usercountjobs "thonnas/api-go/internal/modules/tm-user-count/jobs/user_count"
	"thonnas/api-go/internal/thonnas/contracts"

	"github.com/patrickmn/go-cache"
)

// usercountBuildData stores infrastructure for wire phase
type usercountBuildData struct {
	cfg           *config.Config
	log           *logger.Logger
	thonnasWorker contracts.ThonnasWorker
}

// BuildUserCountModule is called during the Build phase
func BuildUserCountModule(ctx *appmodule.BuildContext) (*appmodule.BuildResult, error) {
	cfg := ctx.Config.(*config.Config)
	log := ctx.Logger.(*logger.Logger)

	// Call BuildModule to register MQTT handlers before MQTT starts
	// This is Phase 1: register handlers into the MQTT bus
	BuildModule(log, cfg, ctx.Contracts.ThonnasCache)

	buildData := &usercountBuildData{
		cfg:           cfg,
		log:           log,
		thonnasWorker: ctx.Contracts.ThonnasWorker,
	}

	return &appmodule.BuildResult{
		PartialModule: buildData,
		Exports:       make(map[string]interface{}),
	}, nil
}

// WireUserCountModule is called during the Wire phase
func WireUserCountModule(buildResult *appmodule.BuildResult, deps appmodule.ModuleDependencies) (appmodule.Module, error) {
	buildData := buildResult.PartialModule.(*usercountBuildData)

	// Get MQTT client from dependencies
	mqttClient := deps.GetRequired("mqtt", "client").(mqtt.MQTTClient)

	// Create fully initialized usercount module with MQTT client
	// This is Phase 2: wire dependencies
	module := NewModule(mqttClient, buildData.log, buildData.cfg)

	if buildData.thonnasWorker != nil {
		jobCache := cache.New(5*time.Minute, 10*time.Minute)
		job := usercountjobs.NewUserCountJob(mqttClient, jobCache, buildData.log, buildData.cfg)
		if err := buildData.thonnasWorker.RegisterJob(job); err != nil {
			return nil, fmt.Errorf("register user count job: %w", err)
		}
	}

	return &UserCountModuleAdapter{
		BaseModule: appmodule.BaseModule{Name: "usercount"},
		module:     module,
	}, nil
}

// UserCountModuleAdapter adapts the usercount module to the appmodule.Module interface
type UserCountModuleAdapter struct {
	appmodule.BaseModule
	module *Module
}

// Start starts the usercount module
func (m *UserCountModuleAdapter) Start(ctx context.Context) error {
	return m.module.Start(ctx)
}

// Stop stops the usercount module
func (m *UserCountModuleAdapter) Stop() error {
	return m.module.Stop()
}

// GetExports returns the usercount module for other modules to use
func (m *UserCountModuleAdapter) GetExports() map[string]interface{} {
	return map[string]interface{}{
		"module": m.module,
	}
}

