package tmworker

import (
	"context"
	"fmt"

	"thonnas/api-go/internal/appmodule"
	"thonnas/api-go/internal/common/logger"
	"thonnas/api-go/internal/config"
	"thonnas/api-go/internal/thonnas/contracts"
)

// jobrunnerBuildData stores infrastructure for wire phase
type jobrunnerBuildData struct {
	cfg           *config.Config
	log           *logger.Logger
	thonnasWorker contracts.ThonnasWorker
}

// BuildJobRunnerModule is called during the Build phase
func BuildJobRunnerModule(ctx *appmodule.BuildContext) (*appmodule.BuildResult, error) {
	cfg := ctx.Config.(*config.Config)
	log := ctx.Logger.(*logger.Logger)

	if _, err := BuildModule(cfg, log); err != nil {
		return nil, fmt.Errorf("failed to build job runner module: %w", err)
	}

	buildData := &jobrunnerBuildData{
		cfg:           cfg,
		log:           log,
		thonnasWorker: ctx.Contracts.ThonnasWorker,
	}

	return &appmodule.BuildResult{
		PartialModule: buildData,
		Exports:       make(map[string]interface{}),
	}, nil
}

// WireJobRunnerModule is called during the Wire phase
func WireJobRunnerModule(buildResult *appmodule.BuildResult, deps appmodule.ModuleDependencies) (appmodule.Module, error) {
	buildData := buildResult.PartialModule.(*jobrunnerBuildData)

	jobs, err := buildData.thonnasWorker.ListJobs()
	if err != nil {
		return nil, fmt.Errorf("list registered Thonnas jobs: %w", err)
	}

	module, err := NewJobRunnerModule(buildData.cfg, buildData.log, jobs)
	if err != nil {
		return nil, fmt.Errorf("failed to wire job runner module: %w", err)
	}

	return &JobRunnerModuleAdapter{
		BaseModule: appmodule.BaseModule{Name: "jobrunner"},
		module:     module,
	}, nil
}

// JobRunnerModuleAdapter adapts the jobrunner module to the appmodule.Module interface
type JobRunnerModuleAdapter struct {
	appmodule.BaseModule
	module *JobRunnerModule
}

// Start starts the jobrunner module
func (m *JobRunnerModuleAdapter) Start(ctx context.Context) error {
	return m.module.Start()
}

// Stop stops the jobrunner module
func (m *JobRunnerModuleAdapter) Stop() error {
	return m.module.Stop()
}

// GetExports returns the jobrunner module and service for other modules to use
func (m *JobRunnerModuleAdapter) GetExports() map[string]interface{} {
	return map[string]interface{}{
		"module":  m.module,
		"service": m.module.GetService(),
	}
}

