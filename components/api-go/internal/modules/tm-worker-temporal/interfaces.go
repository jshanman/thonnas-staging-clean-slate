package tmworker

import (
	types "thonnas/api-go/internal/modules/tm-worker-temporal/types"
)

// Re-export types from the types package for convenience and backward compatibility
// This allows other packages to import from jobrunner instead of jobrunner/types

type (
	// JobInput represents the input data for a job
	JobInput = types.JobInput
	
	// JobResult represents the result of a job execution
	JobResult = types.JobResult
	
	// Job represents a job that can be executed
	Job = types.Job
	
	// ScheduleConfig represents the scheduling configuration for a job
	ScheduleConfig = types.ScheduleConfig
	
	// JobRunner defines the interface for job execution and scheduling
	JobRunner = types.JobRunner
	
	// JobStatus represents the current status of a job
	JobStatus = types.JobStatus
	
	// JobRunnerConfig contains configuration for a job runner implementation
	JobRunnerConfig = types.JobRunnerConfig
)

