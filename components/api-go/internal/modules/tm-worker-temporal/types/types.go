package tmworkertypes

import (
	"context"
	"time"

	"thonnas/api-go/internal/thonnas/contracts"
)

// JobInput represents the input data for a job
type JobInput = contracts.ThonnasJobInput

// JobResult represents the result of a job execution
type JobResult = contracts.ThonnasJobResult

// Job represents a portable Thonnas job registered by feature modules.
type Job = contracts.ThonnasJob

// ScheduleConfig represents the scheduling configuration for a job
type ScheduleConfig = contracts.ThonnasJobSchedule

// JobRunner defines the interface for job execution and scheduling
type JobRunner interface {
	Start() error
	Stop() error
	RegisterJob(job Job) error
	UnregisterJob(jobID string) error
	ExecuteJob(ctx context.Context, jobID string, input JobInput) (JobResult, error)
	ScheduleJob(jobID string) error
	UnscheduleJob(jobID string) error
	PauseJob(jobID string) error
	ResumeJob(jobID string) error
	GetJobStatus(jobID string) (*JobStatus, error)
	ListJobs() ([]Job, error)
}

// JobStatus represents the current status of a job
type JobStatus struct {
	JobID      string    `json:"job_id"`
	Name       string    `json:"name"`
	Status     string    `json:"status"`
	LastRun    time.Time `json:"last_run,omitempty"`
	NextRun    time.Time `json:"next_run,omitempty"`
	Error      string    `json:"error,omitempty"`
	RetryCount int       `json:"retry_count"`
}

// JobRunnerConfig contains configuration for a job runner implementation
type JobRunnerConfig struct {
	MaxConcurrentJobs int
	JobTimeout        time.Duration
	RetryDelay        time.Duration
	CleanupInterval   time.Duration
}

