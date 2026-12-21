# PRD File Rules

## Definitions

- **Project**: Root of the monorepo, encompasses all components
- **Component**: Single codebase in `components/`. One language, one framework max.
- **Module**: Decoupled unit within a component. Interacts via dependency injection.
- **Feature**: Project evolution tracked as `FEAT-{number}`. Single source of requirements.

## Feature File Location

ALL requirements live in: `project/features/FEAT-{number}/`

```
project/features/FEAT-001/
├── feature.md            # Requirements, user stories, acceptance criteria (WHAT)
├── feature.design.md     # Technical architecture, cross-component design (HOW)
└── phases/phase-{n}/
    ├── tasks.md           # Implementation tasks (one per phase)
    └── tasks.verify.md    # Verification tasks
```

## Content Separation (CRITICAL)

- `feature.md` = User stories + acceptance criteria (NEVER code examples or architecture)
- `feature.design.md` = Technical architecture + implementation (NEVER user stories or ACs)

## Task File Rules

- Target: 300-600 lines. Maximum: 800 lines. If >800, split into phases.
- Each task: completable in 0.5-4 hours with effort estimate
- Format: `- [ ] Task description - Est: Xh`
- Completed: `- [x] Task description - Completed: YYYY-MM-DD`

## AI Behavioral Guidelines

- **ALWAYS** read existing PRD files before making code changes
- **ENFORCE** that code changes have corresponding tasks
- **UPDATE** task status immediately after implementation
- **STOP** and ask developer to resolve conflicts in incomplete/conflicting PRDs
- Feature numbers follow `FEAT-{number}` format consistently

## Detailed Templates

For full PRD templates, task file structure, and optimization rules, lifecycle commands (`/plan-req`, `/plan-tasks`) provide detailed guidance automatically.
