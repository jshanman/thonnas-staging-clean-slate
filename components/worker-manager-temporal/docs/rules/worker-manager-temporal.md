---
alwaysApply: true
description: 
---

# Component: Worker Manager - Temporal

## Summary

Temporal workflow engine for managing long-running workflows, scheduled jobs, and distributed task orchestration with automatic retries and state management.

## When to Use

Use for scheduled jobs, long-running workflows, distributed task orchestration, and when durable execution with retries is needed.

**Specific Use Cases**:
- Multi-step workflows with complex state management
- Long-running business processes (hours, days, weeks)
- Distributed task orchestration across services
- Workflows requiring automatic retries and compensation logic
- Scheduled job execution with guaranteed completion
- Saga pattern implementations for distributed transactions
- Workflows with human-in-the-loop steps
- Event-driven workflow orchestration

## When NOT to Use

Avoid for simple one-off tasks or when workflow orchestration overhead is unnecessary.

**Anti-patterns**:
- Simple scheduled jobs (use cron or basic schedulers)
- Fire-and-forget background tasks (use basic worker queues)
- Synchronous API endpoints (use API components directly)
- Stateless request processing
- Simple message passing (use message queues directly)

## Technology Stack

- **Temporal Server**: Workflow orchestration engine
- **Temporal Web UI**: Workflow monitoring and debugging
- **PostgreSQL**: Workflow state persistence
- **gRPC**: Communication protocol

## Integration Points

- **APIs**: Trigger workflows from API endpoints
- **Workers**: Execute workflow activities
- **Databases**: Store workflow state and history
- **Queues**: Process workflow events
- **Monitoring**: OpenTelemetry metrics and traces

## Configuration

Temporal Server configuration includes:
- Workflow execution settings
- Namespace management
- Retention policies
- Search attributes
- Worker registration

