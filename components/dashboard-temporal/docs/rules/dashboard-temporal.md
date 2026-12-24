---
alwaysApply: true
description: 
---

# Component: Dashboard - Temporal

## Summary

Web-based dashboard for Temporal workflow monitoring, debugging, and management. Provides visibility into workflow execution, history, and status.

## When to Use

Use when Temporal Server is deployed and workflow monitoring/debugging is needed.

**Specific Use Cases**:
- Workflow execution monitoring
- Debugging failed or stuck workflows
- Viewing workflow history and events
- Search workflows by various criteria
- Inspect workflow state and variables
- Manual workflow termination/cancellation
- Workflow retry and restart operations
- Task queue monitoring
- Worker status visibility

## When NOT to Use

Avoid if Temporal is not used or when workflow visibility is not required.

**Anti-patterns**:
- When no workflow orchestration is needed
- For general application monitoring (use APM tools)
- When Temporal Server is not deployed

## Technology Stack

- **UI**: Temporal Web UI
- **Backend**: Temporal Server APIs
- **Protocol**: gRPC, HTTP
- **Features**: Search, filtering, workflow inspection

## Integration Points

- **Temporal Server**: Connects to Temporal gRPC endpoint
- **Workers**: Monitors registered workers and task queues
- **Workflows**: Displays workflow execution details

## Configuration

Temporal UI configuration includes:
- Temporal Server connection settings
- Authentication and authorization
- UI customization options
- Search and filter defaults

