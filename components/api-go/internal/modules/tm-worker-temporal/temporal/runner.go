package tmworkertemporal

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"thonnas/api-go/internal/common/logger"
	"thonnas/api-go/internal/config"
	"thonnas/api-go/internal/thonnas/contracts"
	types "thonnas/api-go/internal/modules/tm-worker-temporal/types"

	"go.temporal.io/sdk/client"
	"go.temporal.io/sdk/worker"
)

// TemporalJobRunner implements the JobRunner interface using Temporal
type TemporalJobRunner struct {
	config          *config.Config
	logger          *logger.Logger
	temporalClient  client.Client
	worker          worker.Worker
	jobs            map[string]contracts.ThonnasJob
	jobStatuses     map[string]*types.JobStatus
	mu              sync.RWMutex
	jobRunnerConfig *types.JobRunnerConfig
}

// NewTemporalJobRunner creates a new Temporal-based job runner.
func NewTemporalJobRunner(cfg *config.Config, log *logger.Logger, registeredJobs []contracts.ThonnasJob, jobRunnerConfig *types.JobRunnerConfig) (*TemporalJobRunner, error) {
	// Initialize Temporal client
	// Try client.Dial() first - if it fails due to connection, fall back to NewLazyClient()
	// This allows the service to start even if Temporal isn't immediately available
	var temporalClient client.Client
	var err error

	temporalCfg := cfg.TmWorkerTemporal
	endpoint := resolveTemporalEndpoint(osGetenv, temporalCfg.Endpoint)
	temporalClient, err = client.Dial(client.Options{
		HostPort:  endpoint,
		Namespace: temporalCfg.Namespace,
	})

	if err != nil {
		// Check if it's a configuration error vs connection error
		errStr := err.Error()
		if strings.Contains(errStr, "invalid") ||
			strings.Contains(errStr, "configuration") ||
			strings.Contains(errStr, "parse") {
			// Configuration error - fail immediately
			return nil, fmt.Errorf("failed to create Temporal client (invalid configuration): %w", err)
		}

		// Connection error - fall back to lazy client
		// This allows the service to start and the worker will retry connections
		log.WithFields(map[string]interface{}{
			"endpoint": endpoint,
			"error":    err.Error(),
		}).Warn("Temporal client.Dial() failed, falling back to NewLazyClient()")

		// Use lazy client as fallback - it won't block on connection
		temporalClient, err = client.NewLazyClient(client.Options{
			HostPort:  endpoint,
			Namespace: temporalCfg.Namespace,
		})
		if err != nil {
			// Even lazy client creation failed - this is a configuration issue
			return nil, fmt.Errorf("failed to create Temporal client (even lazy client failed): %w", err)
		}
		log.Info("Temporal lazy client created as fallback (connection will be established when worker starts)")
	}

	if temporalClient == nil {
		return nil, fmt.Errorf("temporal client is nil after creation")
	}

	log.WithFields(map[string]interface{}{
		"endpoint":  endpoint,
		"namespace": temporalCfg.Namespace,
		"taskQueue": temporalCfg.Taskqueue,
	}).Info("Temporal client created successfully")

	// Create worker
	w := worker.New(temporalClient, temporalCfg.Taskqueue, worker.Options{
		MaxConcurrentActivityExecutionSize: jobRunnerConfig.MaxConcurrentJobs,
	})

	runner := &TemporalJobRunner{
		config:          cfg,
		logger:          log,
		temporalClient:  temporalClient,
		worker:          w,
		jobs:            make(map[string]contracts.ThonnasJob),
		jobStatuses:     make(map[string]*types.JobStatus),
		jobRunnerConfig: jobRunnerConfig,
	}

	w.RegisterWorkflow(ThonnasJobWorkflow)
	dispatch := NewJobDispatchActivity(runner.jobLookup)
	w.RegisterActivity(dispatch.ExecuteRegisteredJob)

	for _, job := range registeredJobs {
		if err := runner.RegisterJob(job); err != nil {
			return nil, fmt.Errorf("register job %s: %w", job.GetID(), err)
		}
	}

	return runner, nil
}

func (t *TemporalJobRunner) jobLookup() map[string]contracts.ThonnasJob {
	t.mu.RLock()
	defer t.mu.RUnlock()
	out := make(map[string]contracts.ThonnasJob, len(t.jobs))
	for id, job := range t.jobs {
		out[id] = job
	}
	return out
}

// GetScheduleManager returns a ScheduleManager implementation for this runner
// This method satisfies the ScheduleManagerProvider interface
// Note: Returns interface{} to avoid circular import - module.go will type assert to ScheduleManager
func (t *TemporalJobRunner) GetScheduleManager() interface{} {
	return NewTemporalScheduleManager(t.temporalClient, t, t.config)
}

// Start initializes and starts the job runner
func (t *TemporalJobRunner) Start() error {
	t.logger.Info("Starting Temporal job runner")

	// Jobs are registered on ThonnasWorker during feature module wire (before worker WireLast).
	err := t.syncRegisteredJobs()
	if err != nil {
		return fmt.Errorf("failed to sync registered jobs: %w", err)
	}

	// Wait for Temporal connection to be ready before starting worker
	// The schedule creation (which happens in scheduleDefaultJobs) will trigger the lazy client connection
	// So we wait for that to complete before starting the worker
	go func() {
		// Wait for schedule creation to complete (triggers lazy client connection)
		// This ensures the connection is established before worker starts polling
		time.Sleep(8 * time.Second)

		// Start worker - it will poll for tasks
		// The worker has built-in retry logic for connection issues
		t.logger.Info("Starting Temporal worker (connection should be ready)")
		if err := t.worker.Run(worker.InterruptCh()); err != nil {
			// Worker.Run() only returns on fatal errors or shutdown
			// Connection retries are handled internally by the SDK
			errStr := err.Error()
			if strings.Contains(errStr, "context deadline exceeded") ||
				strings.Contains(errStr, "connection refused") ||
				strings.Contains(errStr, "failed reaching server") ||
				strings.Contains(errStr, "transport:") {
				// Connection error - log but don't fatal (service can continue)
				t.logger.WithFields(map[string]interface{}{
					"error": err.Error(),
				}).Error("Temporal worker connection failed (will retry on next start)")
				return
			}
			// Other errors - log as fatal but don't crash the service
			t.logger.WithFields(map[string]interface{}{
				"error": err.Error(),
			}).Error("Temporal worker failed")
		}
	}()

	// Schedule jobs in background after worker starts
	// This allows the connection to establish before attempting schedule creation
	go func() {
		// Wait a moment for worker to establish connection
		time.Sleep(2 * time.Second)
		t.scheduleDefaultJobs()
	}()

	t.logger.Info("Temporal job runner started successfully")
	return nil
}

// Stop gracefully stops the job runner
func (t *TemporalJobRunner) Stop() error {
	t.logger.Info("Stopping Temporal job runner")

	// Stop worker
	if t.worker != nil {
		t.worker.Stop()
	}

	// Close Temporal client
	if t.temporalClient != nil {
		t.temporalClient.Close()
	}

	t.logger.Info("Temporal job runner stopped successfully")
	return nil
}

// RegisterJob registers a job with the runner and, when its schedule config
// is enabled, creates the corresponding Temporal schedule immediately.
// @intent Without this, a registered job's cron config was pure bookkeeping
// -- nothing in the normal Build->Wire->Start startup path ever called
// ScheduleJob/CreateSchedule, so no scheduled job (e.g. tm-user-count) ever
// actually ran. ScheduleJob already tolerates "schedule already exists" for
// safe re-registration across replicas/restarts.
func (t *TemporalJobRunner) RegisterJob(job contracts.ThonnasJob) error {
	t.mu.Lock()

	t.logger.WithFields(map[string]interface{}{
		"job_id":   job.GetID(),
		"job_name": job.GetName(),
	}).Info("Registering job with Temporal runner")

	// Store job
	t.jobs[job.GetID()] = job

	// Initialize job status
	t.jobStatuses[job.GetID()] = &types.JobStatus{
		JobID:      job.GetID(),
		Name:       job.GetName(),
		Status:     "stopped",
		RetryCount: 0,
	}

	t.mu.Unlock()

	t.logger.WithFields(map[string]interface{}{
		"job_id": job.GetID(),
	}).Info("Job registered with Temporal worker")

	if job.GetScheduleConfig().Enabled {
		if err := t.ScheduleJob(job.GetID()); err != nil {
			// @intent Don't fail registration over a scheduling error -- the Temporal
			// client may still be a lazy client not yet connected; log and move on,
			// matching this file's existing "start even if Temporal isn't available yet" stance.
			t.logger.WithFields(map[string]interface{}{
				"job_id": job.GetID(),
				"error":  err.Error(),
			}).Warn("Failed to create Temporal schedule for job")
		}
	}

	return nil
}

// UnregisterJob removes a job from the runner
func (t *TemporalJobRunner) UnregisterJob(jobID string) error {
	t.mu.Lock()
	defer t.mu.Unlock()

	t.logger.WithFields(map[string]interface{}{
		"job_id": jobID,
	}).Info("Unregistering job from Temporal runner")

	// Remove job
	delete(t.jobs, jobID)
	delete(t.jobStatuses, jobID)

	return nil
}

// ExecuteJob executes a job immediately with the given input
func (t *TemporalJobRunner) ExecuteJob(ctx context.Context, jobID string, input types.JobInput) (types.JobResult, error) {
	t.mu.RLock()
	job, exists := t.jobs[jobID]
	t.mu.RUnlock()

	if !exists {
		return nil, fmt.Errorf("job not found: %s", jobID)
	}

	t.logger.WithFields(map[string]interface{}{
		"job_id": jobID,
	}).Info("Executing job immediately")

	// Update job status
	t.mu.Lock()
	if status, exists := t.jobStatuses[jobID]; exists {
		status.Status = "running"
		status.LastRun = time.Now()
	}
	t.mu.Unlock()

	// Execute job with timeout
	ctx, cancel := context.WithTimeout(ctx, t.jobRunnerConfig.JobTimeout)
	defer cancel()

	result, err := job.Execute(ctx, input)

	// Update job status
	t.mu.Lock()
	if status, exists := t.jobStatuses[jobID]; exists {
		if err != nil {
			status.Status = "error"
			status.Error = err.Error()
			status.RetryCount++
		} else {
			status.Status = "stopped"
			status.Error = ""
		}
	}
	t.mu.Unlock()

	return result, err
}

// ScheduleJob schedules a job to run according to its schedule config
func (t *TemporalJobRunner) ScheduleJob(jobID string) error {
	t.mu.RLock()
	job, exists := t.jobs[jobID]
	t.mu.RUnlock()

	if !exists {
		return fmt.Errorf("job not found: %s", jobID)
	}

	scheduleConfig := job.GetScheduleConfig()
	if !scheduleConfig.Enabled {
		return fmt.Errorf("job scheduling is disabled: %s", jobID)
	}

	t.logger.WithFields(map[string]interface{}{
		"job_id":          jobID,
		"cron_expression": scheduleConfig.CronExpression,
	}).Info("Scheduling job with Temporal")

	// Create Temporal schedule
	temporalCfg := t.config.TmWorkerTemporal
	scheduleOptions := client.ScheduleOptions{
		ID: jobID + "-schedule",
		Spec: client.ScheduleSpec{
			CronExpressions: []string{scheduleConfig.CronExpression},
		},
		Action: &client.ScheduleWorkflowAction{
			Workflow:  ThonnasJobWorkflow,
			TaskQueue: temporalCfg.Taskqueue,
			Args: []interface{}{GenericJobInput{
				JobID:   jobID,
				Payload: job.DefaultInput(),
			}},
		},
		Paused: false,
	}

	_, err := t.temporalClient.ScheduleClient().Create(context.Background(), scheduleOptions)
	if err != nil {
		if IsScheduleAlreadyExistsError(err) {
			handle := t.temporalClient.ScheduleClient().GetHandle(context.Background(), scheduleOptions.ID)
			// Compare current vs desired; skip update if identical
			desc, derr := handle.Describe(context.Background())
			if derr != nil {
				return fmt.Errorf("failed to describe existing schedule: %w", derr)
			}
			currentCron := ""
			if len(desc.Schedule.Spec.CronExpressions) > 0 {
				currentCron = desc.Schedule.Spec.CronExpressions[0]
			}
			desiredCron := ""
			if len(scheduleOptions.Spec.CronExpressions) > 0 {
				desiredCron = scheduleOptions.Spec.CronExpressions[0]
			}
			currentTQ := ""
			currentArgs := ""
			if swa, ok := desc.Schedule.Action.(*client.ScheduleWorkflowAction); ok {
				currentTQ = swa.TaskQueue
				currentArgs = fmt.Sprintf("%v", swa.Args)
			}
			desiredTQ := ""
			desiredArgs := ""
			if swa2, ok := scheduleOptions.Action.(*client.ScheduleWorkflowAction); ok {
				desiredTQ = swa2.TaskQueue
				desiredArgs = fmt.Sprintf("%v", swa2.Args)
			}
			if currentCron == desiredCron && currentTQ == desiredTQ && currentArgs == desiredArgs {
				t.logger.WithFields(map[string]interface{}{
					"schedule_id": scheduleOptions.ID,
				}).Info("Schedule already up-to-date; skipping update")
				return nil
			}
			uerr := handle.Update(context.Background(), client.ScheduleUpdateOptions{
				DoUpdate: func(in client.ScheduleUpdateInput) (*client.ScheduleUpdate, error) {
					sch := in.Description.Schedule
					sch.Spec = &scheduleOptions.Spec
					if swa, ok := scheduleOptions.Action.(*client.ScheduleWorkflowAction); ok {
						if da, ok2 := sch.Action.(*client.ScheduleWorkflowAction); ok2 {
							da.Workflow = swa.Workflow
							da.TaskQueue = swa.TaskQueue
							da.Args = swa.Args
						} else {
							sch.Action = scheduleOptions.Action
						}
					}
					return &client.ScheduleUpdate{Schedule: &sch}, nil
				},
			})
			if uerr != nil {
				return fmt.Errorf("failed to update existing schedule: %w", uerr)
			}
			t.logger.WithFields(map[string]interface{}{
				"schedule_id": scheduleOptions.ID,
			}).Info("Schedule updated with latest configuration")
			t.mu.Lock()
			if status, exists := t.jobStatuses[jobID]; exists {
				status.Status = "running"
				status.NextRun = time.Now().Add(time.Minute)
			}
			t.mu.Unlock()
			return nil
		}
		return fmt.Errorf("failed to create schedule: %w", err)
	}

	// Update job status
	t.mu.Lock()
	if status, exists := t.jobStatuses[jobID]; exists {
		status.Status = "running"
		status.NextRun = time.Now().Add(time.Minute) // Simplified calculation
	}
	t.mu.Unlock()

	return nil
}

// UnscheduleJob removes a job from the schedule
func (t *TemporalJobRunner) UnscheduleJob(jobID string) error {
	t.logger.WithFields(map[string]interface{}{
		"job_id": jobID,
	}).Info("Unscheduling job from Temporal")

	scheduleID := jobID + "-schedule"
	handle := t.temporalClient.ScheduleClient().GetHandle(context.Background(), scheduleID)

	err := handle.Delete(context.Background())
	if err != nil {
		return fmt.Errorf("failed to delete schedule: %w", err)
	}

	// Update job status
	t.mu.Lock()
	if status, exists := t.jobStatuses[jobID]; exists {
		status.Status = "stopped"
		status.NextRun = time.Time{}
	}
	t.mu.Unlock()

	return nil
}

// PauseJob pauses a scheduled job
func (t *TemporalJobRunner) PauseJob(jobID string) error {
	t.logger.WithFields(map[string]interface{}{
		"job_id": jobID,
	}).Info("Pausing job in Temporal")

	scheduleID := jobID + "-schedule"
	handle := t.temporalClient.ScheduleClient().GetHandle(context.Background(), scheduleID)

	err := handle.Pause(context.Background(), client.SchedulePauseOptions{
		Note: "Paused by user request",
	})
	if err != nil {
		return fmt.Errorf("failed to pause schedule: %w", err)
	}

	// Update job status
	t.mu.Lock()
	if status, exists := t.jobStatuses[jobID]; exists {
		status.Status = "paused"
	}
	t.mu.Unlock()

	return nil
}

// ResumeJob resumes a paused job
func (t *TemporalJobRunner) ResumeJob(jobID string) error {
	t.logger.WithFields(map[string]interface{}{
		"job_id": jobID,
	}).Info("Resuming job in Temporal")

	scheduleID := jobID + "-schedule"
	handle := t.temporalClient.ScheduleClient().GetHandle(context.Background(), scheduleID)

	err := handle.Unpause(context.Background(), client.ScheduleUnpauseOptions{
		Note: "Unpaused by user request",
	})
	if err != nil {
		return fmt.Errorf("failed to unpause schedule: %w", err)
	}

	// Update job status
	t.mu.Lock()
	if status, exists := t.jobStatuses[jobID]; exists {
		status.Status = "running"
	}
	t.mu.Unlock()

	return nil
}

// GetJobStatus returns the current status of a job
func (t *TemporalJobRunner) GetJobStatus(jobID string) (*types.JobStatus, error) {
	t.mu.RLock()
	defer t.mu.RUnlock()

	status, exists := t.jobStatuses[jobID]
	if !exists {
		return nil, fmt.Errorf("job not found: %s", jobID)
	}

	// Return a copy to avoid race conditions
	statusCopy := *status
	return &statusCopy, nil
}

// ListJobs returns a list of all registered jobs
func (t *TemporalJobRunner) ListJobs() ([]types.Job, error) {
	t.mu.RLock()
	defer t.mu.RUnlock()

	jobList := make([]types.Job, 0, len(t.jobs))
	for _, job := range t.jobs {
		jobList = append(jobList, job)
	}

	return jobList, nil
}

func (t *TemporalJobRunner) syncRegisteredJobs() error {
	if len(t.jobs) == 0 {
		t.logger.Warn("No Thonnas jobs registered; worker will start without schedules")
	}
	t.logger.WithFields(map[string]interface{}{"job_count": len(t.jobs)}).Info("Synced registered Thonnas jobs")
	return nil
}

// scheduleDefaultJobs schedules all registered default jobs
// This is called after the worker starts to allow connection to establish
func (t *TemporalJobRunner) scheduleDefaultJobs() {
	t.logger.Info("Scheduling default jobs")

	// Get all registered jobs and schedule them
	jobs, err := t.ListJobs()
	if err != nil {
		t.logger.WithFields(map[string]interface{}{
			"error": err.Error(),
		}).Error("Failed to list jobs for scheduling")
		return
	}

	for _, job := range jobs {
		// Retry schedule creation with backoff to handle connection delays
		maxRetries := 5
		baseDelay := 1 * time.Second

		for attempt := 0; attempt < maxRetries; attempt++ {
			err := t.ScheduleJob(job.GetID())
			if err == nil {
				t.logger.WithFields(map[string]interface{}{
					"job_id": job.GetID(),
				}).Info("Successfully scheduled job")
				break
			}

			errStr := err.Error()
			if strings.Contains(errStr, "context deadline exceeded") ||
				strings.Contains(errStr, "connection refused") ||
				strings.Contains(errStr, "failed reaching server") {
				// Connection error - retry with backoff
				if attempt < maxRetries-1 {
					delay := baseDelay * time.Duration(attempt+1)
					t.logger.WithFields(map[string]interface{}{
						"job_id":     job.GetID(),
						"attempt":    attempt + 1,
						"maxRetries": maxRetries,
						"error":      err.Error(),
						"nextRetry":  delay.String(),
					}).Warn("Failed to schedule job, retrying...")
					time.Sleep(delay)
				} else {
					t.logger.WithFields(map[string]interface{}{
						"job_id": job.GetID(),
						"error":  err.Error(),
					}).Error("Failed to schedule job after retries")
				}
			} else {
				// Non-connection error - fail immediately
				t.logger.WithFields(map[string]interface{}{
					"job_id": job.GetID(),
					"error":  err.Error(),
				}).Error("Failed to schedule job (non-connection error)")
				break
			}
		}
	}
}

