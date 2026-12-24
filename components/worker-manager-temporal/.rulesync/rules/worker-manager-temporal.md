---
root: false
targets: ["*"]
globs:
  - "components/worker-manager-temporal/**"
---

# worker-manager-temporal

Temporal workflow engine for long-running workflows, scheduled jobs, distributed orchestration with automatic retries and state persistence.

**Root:** `components/worker-manager-temporal`

**Strategies:**
- [`workflow.orchestration`](../../docs/rules/strategies/worker-manager-temporal--workflow.orchestration.md) - Workflow patterns
- [`workflow.state-management`](../../docs/rules/strategies/worker-manager-temporal--workflow.state-management.md) - State persistence
- [`scheduled-job`](../../docs/rules/strategies/worker-manager-temporal--scheduled-job.md) - Cron scheduling
- [`worker.temporal`](../../docs/rules/strategies/worker-manager-temporal--worker.temporal.md) - Worker config
- [`observe.metrics.otel`](../../docs/rules/strategies/worker-manager-temporal--observe.metrics.otel.md) - Observability

## Lifecycle Context
- **Requirements:** [review](../../sdlc/planning.requirements.review.md)

