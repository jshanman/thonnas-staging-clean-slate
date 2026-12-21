---
paths:
  - components/cicd-github-actions/**
---
# cicd-github-actions

GitHub Actions adapter for portable `thonnas-cicd.json`. Translates `cicd.workflow` into managed `.github/workflows/thonnas*.yml`. JSON contract and schema live in `@thonnas/arch-thonnas`.

**Root:** `components/cicd-github-actions`

**Strategies:**
- [`cicd.workflow`](../../docs/thonnas-cicd-format.md) - Portable `thonnas-cicd.json` (schema: `.thonnas/libs/arch-thonnas/spec/schemas/thonnas-cicd.v1.schema.json`)

## Lifecycle Context
- **Requirements:** [draft](../../sdlc/planning.requirements.draft.md) | [review](../../sdlc/planning.requirements.review.md)
- **Architecture:** [draft](../../sdlc/planning.architecture.draft.md) | [review](../../sdlc/planning.architecture.review.md)
- **Tasks:** [draft](../../sdlc/planning.tasks.draft.md) | [review](../../sdlc/planning.tasks.review.md)
- **Coding:** [draft](../../sdlc/coding.draft.md) | [review](../../sdlc/coding.review.md) | [verify](../../sdlc/coding.verify.md)
