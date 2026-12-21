# Temporal Job Runner

## Overview
Enterprise-grade job orchestration using Temporal which has with durable workflows, automatic retries, and built-in observability.

## Architecture
- **Workflows**: Orchestrate multi-step business logic
- **Activities**: Execute business logic (service calls, API calls, etc.)
- **Workers**: Execute workflows and activities

## Creating New Jobs (AI Instructions)

### 1. Create Activity
```go
// internal/modules/jobrunner/jobs/my_job_activity.go
package jobs

import "go.temporal.io/sdk/activity"

type MyJobActivity struct {
    // dependencies
}

func (a *MyJobActivity) Execute(ctx context.Context, input MyJobInput) (MyJobOutput, error) {
    logger := activity.GetLogger(ctx)
    logger.Info("Executing my job")
    
    // Your business logic here
    
    return result, nil
}
```

### 2. Create Workflow (optional, for scheduled jobs)
```go
// internal/modules/jobrunner/workflows/my_job_workflow.go
package workflows

import "go.temporal.io/sdk/workflow"

func MyJobWorkflow(ctx workflow.Context, input MyJobInput) (MyJobOutput, error) {
    ao := workflow.ActivityOptions{
        StartToCloseTimeout: 30 * time.Second,
        RetryPolicy: &workflow.RetryPolicy{
            MaximumAttempts: 3,
        },
    }
    ctx = workflow.WithActivityOptions(ctx, ao)
    
    var result MyJobOutput
    err := workflow.ExecuteActivity(ctx, "MyJobActivity.Execute", input).Get(ctx, &result)
    return result, err
}
```

### 3. Register in Worker
```go
// internal/modules/jobrunner/worker.go
func (wm *WorkerManager) Start() error {
    w := worker.New(wm.temporalClient, wm.config.TemporalTaskQueue, worker.Options{})
    
    // Register workflow
    w.RegisterWorkflow(workflows.MyJobWorkflow)
    
    // Register activity
    activity := jobs.MyJobActivity{}
    w.RegisterActivity(activity.Execute)
    
    return w.Run(worker.InterruptCh())
}
```

### 4. Trigger Job (one-time or scheduled)
```go
// One-time execution
_, err := temporalClient.ExecuteWorkflow(
    ctx,
    client.StartWorkflowOptions{
        ID:        "my-job-123",
        TaskQueue: "job-queue",
    },
    workflows.MyJobWorkflow,
    input,
)

// Scheduled (via external cron or Temporal schedule feature)
```

## Configuration
Set via environment variables (see ENV.local):
- `TEMPORAL_ENDPOINT`: Temporal server (e.g., `localhost:7233`)
- `TEMPORAL_NAMESPACE`: Namespace (default: `default`)
- `TEMPORAL_TASK_QUEUE`: Task queue name (default: `job-queue`)

## Scheduling

Jobs are automatically scheduled using Temporal's Schedule API:
- **Schedule ID**: `user-count-schedule`  
- **Interval**: Every 1 minute
- **Created automatically** when the application starts
- **Overlap Policy**: Skip (prevents duplicate executions)

To modify the schedule:
- Use Temporal UI at http://localhost:8088
- Or use `PauseSchedule()` / `UnpauseSchedule()` functions

## User Count Job Example
See `internal/modules/jobrunner/jobs/user_count_activity.go` for complete implementation.

## Retries
Temporal handles retries automatically with configurable policies:
- Exponential backoff
- Maximum attempts
- Non-retryable errors
- Timeouts (start-to-close, schedule-to-close)

## Observability
- Temporal Web UI: http://localhost:8088
- Workflow history
- Activity execution logs
- Retry attempts
- Execution time metrics

