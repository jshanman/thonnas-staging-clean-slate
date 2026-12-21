package tmworkertemporal

import (
	"context"
	"fmt"
	"strings"
	"time"

	"thonnas/api-go/internal/common/logger"
	"thonnas/api-go/internal/config"
	types "thonnas/api-go/internal/modules/tm-worker-temporal/types"
	"thonnas/api-go/internal/thonnas/contracts"

	"go.temporal.io/sdk/client"
)

// ManualJobTrigger runs one registered job by id with optional payload override.
type ManualJobTrigger struct {
	JobID   string
	Payload contracts.ThonnasJobInput
}

// TemporalScheduleManager implements ScheduleManager using Temporal.
type TemporalScheduleManager struct {
	client client.Client
	runner *TemporalJobRunner
	config *config.Config
}

// NewTemporalScheduleManager creates a schedule manager bound to a job runner.
func NewTemporalScheduleManager(temporalClient client.Client, runner *TemporalJobRunner, cfg *config.Config) *TemporalScheduleManager {
	return &TemporalScheduleManager{
		client: temporalClient,
		runner: runner,
		config: cfg,
	}
}

// GetClient returns the underlying Temporal client (for advanced operations).
func (m *TemporalScheduleManager) GetClient() client.Client {
	return m.client
}

func (m *TemporalScheduleManager) taskQueue() string {
	return m.config.TmWorkerTemporal.Taskqueue
}

func (m *TemporalScheduleManager) listRegisteredJobs() ([]types.Job, error) {
	return m.runner.ListJobs()
}

// CreateSchedule creates Temporal schedules for all registered Thonnas jobs.
func (m *TemporalScheduleManager) CreateSchedule(log *logger.Logger) error {
	jobs, err := m.listRegisteredJobs()
	if err != nil {
		return fmt.Errorf("list registered jobs: %w", err)
	}
	if len(jobs) == 0 {
		log.Warn("No Thonnas jobs registered; skipping schedule creation")
		return nil
	}

	for _, job := range jobs {
		if err := m.runner.ScheduleJob(job.GetID()); err != nil {
			return fmt.Errorf("schedule job %s: %w", job.GetID(), err)
		}
		log.WithFields(map[string]interface{}{
			"job_id": job.GetID(),
		}).Info("Schedule created for registered job")
	}
	return nil
}

// DescribeSchedule describes schedules for all registered jobs.
func (m *TemporalScheduleManager) DescribeSchedule(log *logger.Logger) error {
	jobs, err := m.listRegisteredJobs()
	if err != nil {
		return fmt.Errorf("list registered jobs: %w", err)
	}
	for _, job := range jobs {
		handle := m.client.ScheduleClient().GetHandle(context.Background(), job.GetID()+"-schedule")
		desc, err := handle.Describe(context.Background())
		if err != nil {
			return fmt.Errorf("describe schedule for %s: %w", job.GetID(), err)
		}
		log.WithFields(map[string]interface{}{
			"job_id": job.GetID(),
			"cron":   desc.Schedule.Spec.CronExpressions,
		}).Info("Schedule described")
	}
	return nil
}

// PauseSchedule pauses schedules for all registered jobs.
func (m *TemporalScheduleManager) PauseSchedule(log *logger.Logger) error {
	jobs, err := m.listRegisteredJobs()
	if err != nil {
		return fmt.Errorf("list registered jobs: %w", err)
	}
	for _, job := range jobs {
		if err := m.runner.PauseJob(job.GetID()); err != nil {
			return fmt.Errorf("pause job %s: %w", job.GetID(), err)
		}
		log.WithFields(map[string]interface{}{"job_id": job.GetID()}).Info("Schedule paused")
	}
	return nil
}

// UnpauseSchedule unpauses schedules for all registered jobs.
func (m *TemporalScheduleManager) UnpauseSchedule(log *logger.Logger) error {
	jobs, err := m.listRegisteredJobs()
	if err != nil {
		return fmt.Errorf("list registered jobs: %w", err)
	}
	for _, job := range jobs {
		if err := m.runner.ResumeJob(job.GetID()); err != nil {
			return fmt.Errorf("resume job %s: %w", job.GetID(), err)
		}
		log.WithFields(map[string]interface{}{"job_id": job.GetID()}).Info("Schedule unpaused")
	}
	return nil
}

// DeleteSchedule deletes schedules for all registered jobs.
func (m *TemporalScheduleManager) DeleteSchedule(log *logger.Logger) error {
	jobs, err := m.listRegisteredJobs()
	if err != nil {
		return fmt.Errorf("list registered jobs: %w", err)
	}
	for _, job := range jobs {
		if err := m.runner.UnscheduleJob(job.GetID()); err != nil {
			return fmt.Errorf("delete schedule for %s: %w", job.GetID(), err)
		}
		log.WithFields(map[string]interface{}{"job_id": job.GetID()}).Info("Schedule deleted")
	}
	return nil
}

// TriggerJobOnce triggers a registered job once (for testing).
func (m *TemporalScheduleManager) TriggerJobOnce(input types.JobInput, log *logger.Logger) error {
	jobID, payload, err := m.resolveTriggerInput(input)
	if err != nil {
		return err
	}

	workflowOptions := client.StartWorkflowOptions{
		ID:        fmt.Sprintf("%s-manual-%d", jobID, time.Now().UnixNano()),
		TaskQueue: m.taskQueue(),
	}

	_, err = m.client.ExecuteWorkflow(context.Background(), workflowOptions, ThonnasJobWorkflow, GenericJobInput{
		JobID:   jobID,
		Payload: payload,
	})
	if err != nil {
		if strings.Contains(err.Error(), "already started") {
			log.WithFields(map[string]interface{}{"job_id": jobID}).Warn("Manual workflow already running")
			return nil
		}
		return fmt.Errorf("trigger workflow for %s: %w", jobID, err)
	}
	log.WithFields(map[string]interface{}{"job_id": jobID}).Info("Manual workflow triggered")
	return nil
}

func (m *TemporalScheduleManager) resolveTriggerInput(input types.JobInput) (string, interface{}, error) {
	if trigger, ok := input.(ManualJobTrigger); ok {
		payload := trigger.Payload
		if payload == nil {
			payload = m.defaultPayloadForJob(trigger.JobID)
		}
		return trigger.JobID, payload, nil
	}

	jobs, err := m.listRegisteredJobs()
	if err != nil {
		return "", nil, fmt.Errorf("list registered jobs: %w", err)
	}
	if len(jobs) == 0 {
		return "", nil, fmt.Errorf("no registered jobs to trigger")
	}
	if len(jobs) > 1 {
		return "", nil, fmt.Errorf("multiple jobs registered; use ManualJobTrigger with job id")
	}

	job := jobs[0]
	payload := input
	if payload == nil {
		payload = job.DefaultInput()
	}
	return job.GetID(), payload, nil
}

func (m *TemporalScheduleManager) defaultPayloadForJob(jobID string) interface{} {
	jobs, err := m.listRegisteredJobs()
	if err != nil {
		return nil
	}
	for _, job := range jobs {
		if job.GetID() == jobID {
			return job.DefaultInput()
		}
	}
	return nil
}

// IsScheduleAlreadyExistsError checks if the error indicates schedule already exists.
// @intent The real Temporal SDK (client.ScheduleClient().Create) returns
// "schedule with this ID is already registered", not "already exists"/"AlreadyExists" --
// confirmed by reading go.temporal.io/sdk's own error text. Without this exact substring,
// every redundant RegisterJob call (multiple ECS replicas, worker restarts) hard-fails
// instead of falling into the update/reconcile path below.
func IsScheduleAlreadyExistsError(err error) bool {
	if err == nil {
		return false
	}
	return strings.Contains(err.Error(), "already exists") ||
		strings.Contains(err.Error(), "AlreadyExists") ||
		strings.Contains(err.Error(), "already registered")
}

