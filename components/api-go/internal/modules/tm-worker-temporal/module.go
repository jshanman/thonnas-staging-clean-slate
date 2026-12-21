package tmworker

import (
	"context"
	"fmt"
	"time"

	"thonnas/api-go/internal/common/logger"
	"thonnas/api-go/internal/config"
	"thonnas/api-go/internal/thonnas/contracts"
	temporal "thonnas/api-go/internal/modules/tm-worker-temporal/temporal"
)

// JobRunnerModule encapsulates job runner functionality
// Equivalent to NestJS @Module decorator
// Follows dependency injection pattern for testability and decoupling
type JobRunnerModule struct {
	config    *config.Config
	logger    *logger.Logger
	jobRunner JobRunner
	service   JobRunnerService
}

// BuildModule provides a standardized builder for jobrunner (no MQTT registrations)
func BuildModule(cfg *config.Config, log *logger.Logger) (*JobRunnerModule, error) {
	return &JobRunnerModule{
		config: cfg,
		logger: log,
	}, nil
}

// NewJobRunnerModule creates and wires up the job runner module.
func NewJobRunnerModule(cfg *config.Config, log *logger.Logger, registeredJobs []contracts.ThonnasJob) (*JobRunnerModule, error) {
	// Create default job runner configuration
	defaultConfig := &JobRunnerConfig{
		MaxConcurrentJobs: 10,
		JobTimeout:        30 * time.Minute,
		RetryDelay:        5 * time.Second,
		CleanupInterval:   1 * time.Hour,
	}

	// Create Temporal job runner directly
	temporalRunner, err := temporal.NewTemporalJobRunner(cfg, log, registeredJobs, defaultConfig)
	if err != nil {
		return nil, err
	}

	// Assign to interface type for proper interface handling
	var jobRunner JobRunner = temporalRunner

	// Get schedule manager from job runner (implementation-specific)
	// This abstraction allows different implementations to provide their own schedule manager
	var scheduleManager ScheduleManager
	// Avoid import cycles by using a generic interface for GetScheduleManager
	if provider, ok := jobRunner.(interface{ GetScheduleManager() interface{} }); ok {
		smAny := provider.GetScheduleManager()
		if sm, ok := smAny.(ScheduleManager); ok {
			scheduleManager = sm
		} else {
			return nil, fmt.Errorf("job runner returned invalid schedule manager type")
		}
	} else {
		return nil, fmt.Errorf("job runner does not provide a schedule manager")
	}

	// Initialize service layer with schedule manager
	service := NewJobRunnerService(cfg, log, scheduleManager)

	return &JobRunnerModule{
		config:    cfg,
		logger:    log,
		jobRunner: jobRunner,
		service:   service,
	}, nil
}

// Start initializes and starts the job runner
func (m *JobRunnerModule) Start() error {
	m.logger.Info("Starting job runner module")

	// Start the job runner
	if err := m.jobRunner.Start(); err != nil {
		return err
	}

	m.logger.Info("Job runner module started successfully")
	return nil
}

// Stop gracefully stops the job runner
func (m *JobRunnerModule) Stop() error {
	m.logger.Info("Stopping job runner module")

	// Stop the job runner
	if err := m.jobRunner.Stop(); err != nil {
		return err
	}

	m.logger.Info("Job runner module stopped successfully")
	return nil
}

// GetService returns the service for dependency injection
func (m *JobRunnerModule) GetService() JobRunnerService {
	return m.service
}

// GetJobRunner returns the job runner for advanced operations
func (m *JobRunnerModule) GetJobRunner() JobRunner {
	return m.jobRunner
}

// RegisterJob registers a job with the job runner
func (m *JobRunnerModule) RegisterJob(job Job) error {
	return m.jobRunner.RegisterJob(job)
}

// ExecuteJob executes a job immediately
func (m *JobRunnerModule) ExecuteJob(ctx context.Context, jobID string, input JobInput) (JobResult, error) {
	return m.jobRunner.ExecuteJob(ctx, jobID, input)
}

// ScheduleJob schedules a job to run according to its schedule
func (m *JobRunnerModule) ScheduleJob(jobID string) error {
	return m.jobRunner.ScheduleJob(jobID)
}

// ListJobs returns all registered jobs
func (m *JobRunnerModule) ListJobs() ([]Job, error) {
	return m.jobRunner.ListJobs()
}

