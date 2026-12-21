# Temporal Integration Guide

## Quick Start

To integrate Temporal into your application using the NestJS-style module pattern:

### 1. Import Required Packages

```go
import (
    "baseline-cursor-v3/api-go/internal/modules/jobrunner"
)
```

### 2. Initialize Module in main.go

Add to your `Application` struct:
```go
type Application struct {
    // ... existing fields ...
    jobRunnerModule *jobrunner.JobRunnerModule
}
```

In `NewApplication()`:
```go
// Initialize metrics provider
metricsProvider, err := metrics.NewOpenTelemetryProvider(&metrics.MetricsConfig{
    ServiceName:  cfg.ServiceName,
    Environment:  cfg.Environment,
    OTelEndpoint: cfg.OTelEndpoint,
}, log)
if err != nil {
    return nil, fmt.Errorf("failed to initialize metrics: %w", err)
}

// Initialize job runner module with metrics
jobRunnerModule, err := jobrunner.NewJobRunnerModule(cfg, log, metricsProvider)
if err != nil {
    return nil, fmt.Errorf("failed to initialize job runner: %w", err)
}

// Start the module (creates schedule and starts worker)
if err := jobRunnerModule.Start(); err != nil {
    return nil, fmt.Errorf("failed to start job runner: %w", err)
}

return &Application{
    // ... existing fields ...
    jobRunnerModule: jobRunnerModule,
}, nil
```

### 3. Cleanup on Shutdown

In `Shutdown()`:
```go
if app.jobRunnerModule != nil {
    app.jobRunnerModule.Stop()
}
```

## Module Methods

### Start the Module
```go
err := module.Start() // Starts worker and creates schedule
```

### Stop the Module
```go
err := module.Stop() // Gracefully stops worker and closes client
```

### Access the Service
```go
service := module.GetService()
// Use service methods for schedule management
```

### Access Temporal Client (Advanced)
```go
// Note: Direct Temporal client access is implementation-specific
// The module uses dependency injection with ScheduleManager interface
// For Temporal-specific operations, access the Temporal runner directly:
temporalRunner := module.GetJobRunner().(*temporal.TemporalJobRunner)
scheduleManager := temporalRunner.GetScheduleManager().(*temporal.TemporalScheduleManager)
client := scheduleManager.GetClient()
```

## Service Methods

Control the schedule programmatically via the service:

```go
service := module.GetService()

// Pause schedule
service.PauseSchedule()

// Unpause schedule
service.UnpauseSchedule()

// Get schedule info
service.DescribeSchedule()

// Delete schedule
service.DeleteSchedule()

// Trigger job once (for testing)
input := user_count.UserCountActivityInput{}
service.TriggerJobOnce(input)
```

## Schedule Configuration

The schedule is automatically created on startup:
- **Schedule ID**: `user-count-schedule`
- **Interval**: Every 1 minute
- **Workflow**: `UserCountWorkflow`
- **Task Queue**: From config (TEMPORAL_TASK_QUEUE)
- **Overlap Policy**: Skip (prevents duplicate executions)

## Monitoring

Access Temporal UI at http://localhost:8088 to:
- View schedule status
- Monitor workflow executions
- View execution history
- Debug failed workflows

## Metrics Integration

The job runner automatically tracks metrics for all workflows and activities:

- **Workflow metrics**: started, completed, failed, duration
- **Activity metrics**: started, completed, failed, duration

Metrics are exported via OpenTelemetry to your OTLP backend (e.g., SigNoz).

See [METRICS.md](./METRICS.md) for detailed information about available metrics and how to query them.

## Dependency Injection & Testing

The module pattern enables easy mocking and testing:

```go
// Mock the service interface
type MockJobRunnerService struct {
    // Implement JobRunnerService interface
}

// Inject mock in tests
func TestSomething(t *testing.T) {
    mockService := &MockJobRunnerService{}
    // Use mockService for testing
}
```

