package tmworker

import (
	"thonnas/api-go/internal/config"
	types "thonnas/api-go/internal/modules/tm-worker-temporal/types"
	"thonnas/api-go/internal/common/logger"
)

// JobRunnerService defines the interface for job runner operations
// Interface-based design enables dependency injection and mocking
type JobRunnerService interface {
	CreateSchedule() error
	DescribeSchedule() error
	PauseSchedule() error
	UnpauseSchedule() error
	DeleteSchedule() error
	TriggerJobOnce(input types.JobInput) error
}

// JobRunnerServiceImpl implements JobRunnerService
type JobRunnerServiceImpl struct {
	config          *config.Config
	logger          *logger.Logger
	scheduleManager ScheduleManager
}

// NewJobRunnerService creates a new job runner service
func NewJobRunnerService(cfg *config.Config, log *logger.Logger, scheduleManager ScheduleManager) JobRunnerService {
	return &JobRunnerServiceImpl{
		config:          cfg,
		logger:          log,
		scheduleManager: scheduleManager,
	}
}

// CreateSchedule creates schedules for all registered Thonnas jobs.
func (s *JobRunnerServiceImpl) CreateSchedule() error {
	return s.scheduleManager.CreateSchedule(s.logger)
}

// DescribeSchedule retrieves information about the schedule
func (s *JobRunnerServiceImpl) DescribeSchedule() error {
	return s.scheduleManager.DescribeSchedule(s.logger)
}

// PauseSchedule pauses the schedule
func (s *JobRunnerServiceImpl) PauseSchedule() error {
	return s.scheduleManager.PauseSchedule(s.logger)
}

// UnpauseSchedule unpauses the schedule
func (s *JobRunnerServiceImpl) UnpauseSchedule() error {
	return s.scheduleManager.UnpauseSchedule(s.logger)
}

// DeleteSchedule deletes the schedule
func (s *JobRunnerServiceImpl) DeleteSchedule() error {
	return s.scheduleManager.DeleteSchedule(s.logger)
}

// TriggerJobOnce triggers the job once for testing
func (s *JobRunnerServiceImpl) TriggerJobOnce(input types.JobInput) error {
	return s.scheduleManager.TriggerJobOnce(input, s.logger)
}

