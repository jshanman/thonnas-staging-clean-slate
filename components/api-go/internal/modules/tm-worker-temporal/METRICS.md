# Job Runner Metrics

## Overview

The job runner automatically tracks metrics for all workflows and activities using a custom middleware integrated with the OpenTelemetry metrics system.

## Metrics

### Workflow Metrics

- **`jobrunner_workflow_started_total`** - Counter: Number of workflow executions started
  - Labels: `workflow` (workflow name)
  
- **`jobrunner_workflow_completed_total`** - Counter: Number of successful workflow executions
  - Labels: `workflow` (workflow name)
  
- **`jobrunner_workflow_failed_total`** - Counter: Number of failed workflow executions
  - Labels: `workflow` (workflow name), `error` (error type)
  
- **`jobrunner_workflow_duration_seconds`** - Histogram: Duration of workflow executions
  - Labels: `workflow` (workflow name)
  - Note: Temporarily tracked by Temporal SDK's OTLP exporter

### Activity Metrics

- **`jobrunner_activity_started_total`** - Counter: Number of activity executions started
  - Labels: `activity` (activity name)
  
- **`jobrunner_activity_completed_total`** - Counter: Number of successful activity executions
  - Labels: `activity` (activity name)
  
- **`jobrunner_activity_failed_total`** - Counter: Number of failed activity executions
  - Labels: `activity` (activity name), `error` (error type)
  
- **`jobrunner_activity_duration_seconds`** - Histogram: Duration of activity executions
  - Labels: `activity` (activity name)

## Integration with Temporal SDK

### Temporal's Built-in Metrics

Temporal SDK automatically exports metrics via OTLP for:

- Workflow execution metrics
- Activity execution metrics
- Task queue metrics
- Worker health metrics

These are exported to the configured OpenTelemetry collector endpoint.

### Custom Application Metrics

Our metrics middleware adds application-level metrics that complement Temporal's metrics:

- Track specific job names (UserCountJob, etc.)
- Custom labels for filtering and grouping
- Integration with application-level alerting

## Configuration

Metrics are automatically enabled when the metrics provider is injected into the job runner module:

```go
// In main.go or application initialization
metricsProvider, _ := metrics.NewOpenTelemetryProvider(&metrics.MetricsConfig{
    ServiceName: "api-go",
    Environment: "dev",
    OTelEndpoint: "signoz:4317",
}, logger)

// Inject into job runner module
jobRunnerModule, _ := jobrunner.NewJobRunnerModule(cfg, logger, metricsProvider)
```

## Viewing Metrics

### Temporal UI

Access Temporal UI at http://localhost:8088 to view:
- Workflow execution history
- Activity execution details
- Task queue metrics

### SigNoz / OpenTelemetry Dashboard

Access your OTLP-compatible observability backend (e.g., SigNoz at http://localhost:3301) to view:
- Custom application metrics
- Temporal SDK metrics
- Combined observability view

## Querying Metrics

### PromQL Examples (SigNoz supports PromQL)

```promql
# Total workflow executions
sum(rate(jobrunner_workflow_started_total[5m])) by (workflow)

# Workflow success rate
sum(rate(jobrunner_workflow_completed_total[5m])) by (workflow) 
/ sum(rate(jobrunner_workflow_started_total[5m])) by (workflow)

# Activity failure rate
sum(rate(jobrunner_activity_failed_total[5m])) by (activity)
/ sum(rate(jobrunner_activity_started_total[5m])) by (activity)

# P95 activity duration
histogram_quantile(0.95, 
  sum(rate(jobrunner_activity_duration_seconds_bucket[5m])) by (activity, le)
)
```

## Architecture

### Metrics Flow

```
Application Code
    ↓
Temporal Worker (with metrics middleware)
    ↓
OpenTelemetry Metrics Exporter
    ↓
OTLP Collector (SigNoz, etc.)
    ↓
Observability Backend
```

### Middleware Integration

The `MetricsMiddleware` intercepts all workflow and activity executions:

1. Before execution: Record "started" counter
2. After execution: Record "completed" or "failed" counter + duration histogram
3. Exports to OTLP backend via `MetricsProvider` interface

## Best Practices

### Metric Labels

- Use consistent label names (defined in `metrics/interface.go`)
- Keep label cardinality low to avoid metric explosion
- Use label values that enable useful filtering

### Metric Retention

- Configure appropriate retention policies in your OTLP backend
- Consider metric sampling for high-volume jobs
- Use time-based retention for raw metrics

### Alerting

Set up alerts for:
- High failure rates: `rate(jobrunner_workflow_failed_total[5m]) > 0.1`
- Slow executions: `histogram_quantile(0.95, jobrunner_activity_duration_seconds) > 60`
- Workflow backlog: Monitor Temporal's internal queue metrics

## Troubleshooting

### Metrics Not Appearing

1. Check OTLP endpoint configuration
2. Verify Temporal SDK can connect to Temporal server
3. Check SigNoz/OTLP backend is running
4. Verify `MetricsProvider` is properly injected

### High Cardinality

If metrics create too many time series:
1. Reduce label cardinality
2. Aggregate metrics at collection time
3. Use metric sampling strategies



