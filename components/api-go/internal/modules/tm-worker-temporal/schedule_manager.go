package tmworker

import (
	types "thonnas/api-go/internal/modules/tm-worker-temporal/types"
	"thonnas/api-go/internal/common/logger"
)

// ScheduleManager defines an interface for managing job schedules
// This abstraction allows for different implementations (Temporal, Redis, in-memory, etc.)
type ScheduleManager interface {
	// CreateSchedule creates a schedule for a job
	CreateSchedule(log *logger.Logger) error
	
	// DescribeSchedule retrieves information about the schedule
	DescribeSchedule(log *logger.Logger) error
	
	// PauseSchedule pauses the schedule
	PauseSchedule(log *logger.Logger) error
	
	// UnpauseSchedule unpauses the schedule
	UnpauseSchedule(log *logger.Logger) error
	
	// DeleteSchedule deletes the schedule
	DeleteSchedule(log *logger.Logger) error
	
	// TriggerJobOnce triggers the job once (for testing)
	// Uses JobInput interface to avoid circular dependencies
	TriggerJobOnce(input types.JobInput, log *logger.Logger) error
}

// ScheduleManagerProvider is an interface for job runners that can provide a schedule manager
// This allows the module to get the appropriate schedule manager for the job runner implementation
type ScheduleManagerProvider interface {
	GetScheduleManager() ScheduleManager
}

