---
paths:
  - '**/.rulesync/**'
  - '**/docs/rules/**'
---
# Global Component Documentation Convention

Every component or module in the monorepo **MUST** expose a minimal, always-loaded rulesync file plus mode-specific documentation. This ensures AI agents have full project context and follow conventions deterministically.

## File Structure

```
components/{component}/
├── .rulesync/
│   └── rules/
│       └── {component}.md           # Always-loaded rule (≤1500 chars)
└── docs/
    └── rules/
        ├── {component}.planning.md      # Verbose planning guidance
        ├── {component}.reviewing.md     # Verbose review checklist
        ├── {component}.implementing.md  # Verbose implementation patterns
        └── {component}.troubleshooting.md # Verbose debug guide
```

## Always-Loaded Rule Requirements

**Location:** `components/{component}/.rulesync/rules/{component}.md`

**Token Budget:** ≤1500 characters (~400 tokens) - this file is loaded in EVERY AI session.

**Required YAML Header:**
```yaml
---
root: false
targets: ["*"]
cursor:
  alwaysApply: true
---
```

**Required Body Structure:**
```markdown
# {component-name}

{One-line description of component purpose}

**Root:** `components/{component}`
**Strategies:** [strategy-1](link), [strategy-2](link)

## 📋 Planning
{Strong directive with 1-2 critical checkpoints}

## 🔍 Reviewing
{Strong directive with 1-2 critical checkpoints}

## 🔨 Implementing
{Strong directive with 1-2 critical checkpoints}

## 🔧 Troubleshooting
{Strong directive with 1-2 critical checkpoints}
```

## Mode Section Requirements

Each mode section MUST use **strong directive language** to maximize AI compliance:

### Language Patterns

| Pattern | Example | Purpose |
|---------|---------|---------|
| Explicit trigger | "WHEN planning features involving this component" | AI knows exactly when to apply |
| Imperative command | "YOU MUST" | Stronger than "should" or "consider" |
| Checkboxes | "☐ Include rate limiting" | Implies verification required |
| Consequences | "⚠️ INCOMPLETE AC = REJECTED" | Stakes are clear |
| Action verbs | "STOP", "FIRST", "FLAG", "VERIFY" | Direct behavioral instruction |

### Mode Section Template

```markdown
## {emoji} {Mode}
**WHEN {trigger condition}, YOU MUST:**
1. ☐ {Non-negotiable requirement 1}
2. ☐ {Non-negotiable requirement 2}

⚠️ **{CONSEQUENCE}.** Full {checklist/guide}: [{component}.{mode}.md](link)
```

### Mode Definitions

| Mode | Emoji | Trigger Words | AI Should |
|------|-------|---------------|-----------|
| Planning | 📋 | "plan", "design", "story", "requirements", "AC" | Think about WHAT and WHY |
| Reviewing | 🔍 | "review", "check", "look for", "feedback" | Evaluate and FLAG issues |
| Implementing | 🔨 | "add", "create", "build", "implement", "write" | Follow patterns exactly |
| Troubleshooting | 🔧 | "fix", "debug", "broken", "error", "not working" | Diagnose systematically |

## Mode-Specific Documentation

**Location:** `components/{component}/docs/rules/{component}.{mode}.md`

These files contain **verbose guidance** that AI reads on-demand when the always-loaded rule directs it. They are NOT auto-loaded (preserves token budget).

**Naming Convention:**
- `{component}.planning.md` - Full planning checklist, AC templates
- `{component}.reviewing.md` - Complete review checklist, common issues
- `{component}.implementing.md` - Full code patterns, examples
- `{component}.troubleshooting.md` - Diagnostic procedures, common fixes

## Complete Example

**Always-loaded rule** (`components/api-go/.rulesync/rules/api-go.md`):

```markdown
# api-go

Go-based REST API service using Echo framework.

**Root:** `components/api-go`
**Strategies:** [api.rest](../../docs/rules/strategies/api-go--api.rest.md), [auth.jwt](../../docs/rules/strategies/api-go--auth.jwt.md)

## 📋 Planning
**WHEN planning features involving this component, YOU MUST include in AC:**
1. ☐ Rate limiting requirements
2. ☐ Auth level (public/authenticated/admin)

⚠️ **INCOMPLETE AC = REJECTED.** Full checklist: [api-go.planning.md](../../docs/rules/api-go.planning.md)

## 🔍 Reviewing
**WHEN reviewing code/plans for this component, YOU MUST check:**
1. ☐ Error handling uses standard error types
2. ☐ Endpoints have OpenAPI annotations

⚠️ **FLAG any violations.** Full checklist: [api-go.reviewing.md](../../docs/rules/api-go.reviewing.md)

## 🔨 Implementing
**WHEN writing code in this component, YOU MUST:**
1. ☐ Use `echo.Context` for request handling
2. ☐ Return errors via `echo.HTTPError`

⚠️ **NON-COMPLIANT code = REJECTED.** Full patterns: [api-go.implementing.md](../../docs/rules/api-go.implementing.md)

## 🔧 Troubleshooting
**WHEN debugging issues in this component, FIRST:**
1. ☐ Check logs: `docker logs api-go`
2. ☐ Verify auth token format

⚠️ **Do NOT guess.** Diagnostic guide: [api-go.troubleshooting.md](../../docs/rules/api-go.troubleshooting.md)
```

## Enforcement

- **Creating components:** Scaffold rule file and mode docs before adding business logic
- **Code review:** REJECT changes to components lacking required rule structure
- **Token discipline:** Move ALL verbose content to mode docs; keep rule file ≤1500 chars
- **Strong language:** Use imperative commands (MUST, STOP, VERIFY); avoid weak words (should, consider, might)

## Prohibited in Always-Loaded Rules

- ❌ Implementation details (put in `.implementing.md`)
- ❌ Code examples >3 lines (put in `.implementing.md`)
- ❌ Acceptance criteria templates (put in `.planning.md`)
- ❌ Historical context or rationale
- ❌ Weak language ("should", "consider", "you might want to")
