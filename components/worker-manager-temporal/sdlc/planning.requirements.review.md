# Worker-Manager-Temporal: Requirements Review Checklist

Review the feature.md for Temporal workflow considerations.

## Workflow Design (CRITICAL)

- [ ] Workflow steps clearly defined
- [ ] Activity boundaries identified
- [ ] Compensation/rollback logic specified
- [ ] Workflow idempotency considered

**Flag as CRITICAL if:**
- Multi-step processes lack workflow definition
- No compensation logic for reversible operations

## Activity Configuration (CRITICAL)

- [ ] Retry policies specified for each activity
- [ ] Timeout requirements documented
- [ ] Heartbeat intervals for long-running activities
- [ ] Activity idempotency guaranteed

**Flag as CRITICAL if:**
- Activities lack retry configuration
- Long-running activities lack heartbeat

## Scheduling (IMPORTANT)

- [ ] Cron schedule requirements documented
- [ ] Timezone considerations addressed
- [ ] Overlap handling specified (skip, queue, terminate)
- [ ] Schedule modification requirements

**Flag as IMPORTANT if:**
- Scheduled features lack cron specification
- No overlap handling strategy

## State Management (IMPORTANT)

- [ ] Workflow state requirements documented
- [ ] Query handlers identified for state inspection
- [ ] Signal handlers for external events specified
- [ ] State versioning for workflow updates

**Flag as IMPORTANT if:**
- Stateful workflows lack state documentation
- No query handlers for monitoring needs

## Error Handling (IMPORTANT)

- [ ] Error scenarios documented
- [ ] Non-retryable errors identified
- [ ] Human intervention points specified
- [ ] Alerting requirements for failures

**Flag as IMPORTANT if:**
- Critical workflows lack error handling
- No alerting for workflow failures

## Performance (NICE-TO-HAVE)

- [ ] Workflow throughput estimates
- [ ] Worker scaling requirements
- [ ] History size considerations

**Flag as NICE-TO-HAVE if:**
- High-volume workflows could optimize performance

