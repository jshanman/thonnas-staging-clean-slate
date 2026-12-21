---
root: false
targets: ["*"]
globs:
  - "components/api-nest/**"
---

# api-nest

Primary NestJS backend API for business logic, CRUD, authentication, feature flags, and integrations. TypeScript-based with PostgreSQL/MongoDB.

**Root:** `components/api-nest`

**Deep Dive** 
- Read when creating code within this component: [`overview`](../../docs/rules/api-nest.md) - REST API patterns

**Strategies:**
- [`observe.logging.structured`](../../docs/rules/strategies/api-nest--observe.logging.structured.md) - Structured logs
- [`comms.http.rest`](../../docs/rules/strategies/api-nest--comms.http.rest.md) - REST API patterns
- [`config.env`](../../docs/rules/strategies/api-nest--config.env.md) - Environment config

## Lifecycle Context
- **Requirements:** [draft](../../sdlc/planning.requirements.draft.md) | [review](../../sdlc/planning.requirements.review.md)
- **Architecture:** [draft](../../sdlc/planning.architecture.draft.md) | [review](../../sdlc/planning.architecture.review.md)
- **Tasks:** [draft](../../sdlc/planning.tasks.draft.md) | [review](../../sdlc/planning.tasks.review.md)
- **Coding:** [draft](../../sdlc/coding.draft.md) | [review](../../sdlc/coding.review.md) | [verify](../../sdlc/coding.verify.md)

