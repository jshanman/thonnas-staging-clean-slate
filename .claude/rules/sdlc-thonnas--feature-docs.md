# Feature Documentation Standards

## Definitions

| Term | Definition |
|------|------------|
| **Feature** | Project evolution tracked as `FEAT-{number}`. Single source of requirements. |
| **Component** | Single codebase in `components/`. One language, one framework max. |
| **Module** | Decoupled unit within a component. Interacts via dependency injection. |

## Feature File Location

**ALL requirements live in:** `project/features/FEAT-{number}/`

```
project/features/FEAT-001/
├── feature.md           # Requirements, user stories, acceptance criteria
├── feature.design.md    # Technical architecture, cross-component design
└── {phase}.tasks.md     # Implementation tasks (one per phase/aspect)
```

## Task File Rules

| Rule | Requirement |
|------|-------------|
| **Naming** | `feature.phase-{n}.tasks.md` (e.g., `feature.phase-1.tasks.md`) |
| **Size** | 300-800 lines max. If >800, split into phases. |
| **Scope** | One phase or aspect per file. Never combine unrelated work. |
| **Format** | Checkboxes with effort estimates: `- [ ] Task - Est: 2h` |

## Task File Template

```markdown
# {Phase/Aspect} Tasks

**Feature:** [FEAT-XXX](../feature.md)
**Design:** [feature.design.md](../feature.design.md)

## Tasks

### {Section}
- [ ] Task description - Est: Xh
- [ ] Another task - Est: Xh

## Acceptance Criteria
- [ ] Criterion 1
- [ ] Criterion 2
```

## Cross-References

- Link task files FROM feature.design.md
- Link TO feature.md and feature.design.md FROM task files
- Use relative paths: `[Design](../feature.design.md#section)`
