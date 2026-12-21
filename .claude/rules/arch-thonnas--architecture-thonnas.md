---
paths:
  - .thonnas/libs/arch-thonnas/**
---
# architecture-thonnas

Canonical governance layer for UseCases, Modules, Components, and Strategies. Defines cross-component conventions for Thonnas projects.

**Root:** `.thonnas/libs/arch-thonnas` (consumer install path; lib repo root = `lib/`)

**Strategies:**
- [`cicd.workflow`](../../spec/strategies/docs/cicd.workflow.md) - Portable `thonnas-cicd.json` (schema: `spec/schemas/thonnas-cicd.v1.schema.json`)
- [`cicd.e2e-build`](../../spec/strategies/docs/cicd.e2e-build.md) - Cross-component builds
- [`config.env`](../../spec/strategies/docs/config.env.md) - Config management (`thonnas-config.json`)
- [`config.infra`](../../spec/strategies/docs/config.infra.md) - Infrastructure endpoints (`thonnas-infra.json`)

## Lifecycle Context
- **Requirements:** [draft](../../sdlc/planning.requirements.draft.md) | [review](../../sdlc/planning.requirements.review.md)
- **Architecture:** [draft](../../sdlc/planning.architecture.draft.md) | [review](../../sdlc/planning.architecture.review.md)
- **Tasks:** [draft](../../sdlc/planning.tasks.draft.md) | [review](../../sdlc/planning.tasks.review.md)
- **Coding:** [draft](../../sdlc/coding.draft.md) | [review](../../sdlc/coding.review.md) | [verify](../../sdlc/coding.verify.md)
- **Learnings:** [draft](../../sdlc/learnings.draft.md)
