---
paths:
  - .thonnas/libs/arch-thonnas/**
---
# Thonnas Core Architecture Model v3

## Purpose

This document defines the Thonnas Core Model v3 - a layered architecture framework that enables AI agents to reason about software systems, select appropriate technologies, and generate diff-based module packages for installation into customer projects.

**For AI Agents:** This is your architectural reasoning framework. Use this model to understand requirements, select strategies, choose components, and generate code that follows consistent patterns.

---

## Overview

Thonnas is a marketplace platform that allows developers to install pre-built modules and components into their projects as version-controlled diffs. The platform requires a consistent, AI-understandable architecture so that:

1. **Requirements can be translated into technical implementations**
2. **AI can select appropriate strategies for solving problems**
3. **Components can be matched to strategies**
4. **Modules can be composed across multiple components**
5. **Dependencies can be automatically resolved**
6. **Conflicts can be detected before installation**

---

## 🔥 CRITICAL: Inline Intent Comments (ALWAYS APPLY)

**MANDATORY RULE:** When generating ANY code (patches, modules, new files), ALWAYS include inline `@intent` comments.

### Format
```typescript
// @intent <concise description of what this change achieves>
```

**Optional: Include UseCase reference for traceability**
```typescript
// @intent [Password@2.1.0] Add rate limiting to prevent brute force attacks
```

### Placement Rules
1. **Before new code blocks** - Place immediately above the new code
2. **At change points** - Where behavior meaningfully changes
3. **One per logical change** - Each distinct intent gets its own comment

### Style Guide
- **Length**: One sentence, ≤80 characters
- **Mood**: Imperative ("Add", "Update", "Fix", not "Adds", "Adding")
- **Specificity**: Describe WHAT this specific change does, not general feature
- **Clarity**: AI-optimized - clear enough for AI to understand during installation

### Examples

#### ✅ GOOD
```typescript
// @intent Add rate limiting to prevent brute force attacks
await this.checkRateLimit(email);

// @intent Cache expensive database query results
const cached = await this.cache.get(key);

// @intent [Auth@1.0.0] Track login attempts for security monitoring
this.recordLoginAttempt(email, result);
```

#### ❌ BAD
```typescript
// Add rate limiting (too vague, missing @ annotation)
await this.checkRateLimit(email);

// This code checks the cache and returns it if found (too verbose, not concise)
const cached = await this.cache.get(key);

// Login tracking (too brief, missing action verb and @ annotation)
this.recordLoginAttempt(email, result);
```

### Advanced: Multi-Line Intent with Context

For complex changes near customizable code:

```typescript
/**
 * @intent Add input validation for security
 * @preserves Existing custom validators if present
 * @integrates-with User-defined validation hooks
 * @usecase Auth@1.0.0
 */
if (!isValid(input)) throw new Error('Invalid input');
```

**Single-line format for simple changes:**
```typescript
// @intent Add input validation for security
if (!isValid(input)) throw new Error('Invalid input');
```

### Why This Matters

**Validation Results:**
- CodeLlama 7B: ✅ Good → ✅✅ Excellent (with intents)
- DeepSeek-R1 8B: ❌ Wrong → ✅ Correct (with intents)
- DeepSeek-R1 32B: ✅✅ Excellent → ✅✅✅ Faster (with intents)

**Impact:**
- 20-40% better AI installation success rate
- 30%+ reduction in manual intervention
- 32% faster AI decision time (8B model)
- Enables smaller models (7B) to match larger models (32B)

### When to Add Intent Comments

**ALWAYS:**
- ✅ New function/method additions
- ✅ New class/interface definitions
- ✅ Significant logic changes (>3 lines)
- ✅ Integration points with external systems
- ✅ Security-related changes
- ✅ Performance optimizations

**OPTIONAL:**
- ⚠️ Trivial variable declarations
- ⚠️ Import statements (unless unusual)
- ⚠️ Simple assignments

### AI Agent Responsibilities

**When generating code:**
1. Analyze what the code achieves
2. Write concise intent comment
3. Place immediately before new code
4. Validate: Is intent clear for another AI to understand?
5. If uncertain, err on side of adding intent

**When creating patches:**
- Include intent comments in patch content
- Intent becomes part of the diff
- Essential for AI-assisted installation

**When reviewing code:**
- Suggest adding intents where missing
- Improve vague or verbose intents
- Ensure intents match actual behavior

---

## The 7-Layer Architecture Model

The Thonnas model consists of 7 layers that flow from business intent to concrete implementation:

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ 1. USER STORIES (WHY - business intent)                                       │
│    Defined through PRD process (feature.md, feature.design.md, tasks.md)      │
│    Created from natural-language prompts and stakeholder input                │
│    Describe desired outcomes and acceptance criteria                          │
└───────────────────────────────────────────────────────────────────────────────┘
                                      ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│ 2. USE CASES (WHAT - scenario-driven behavioral flows)                        │
│    Each user story expands into one or more UseCases                          │
│    Represent end-to-end workflows from a user's perspective                   │
│    Example: "User registers with email and password"                          │
│    Define key states, triggers, and expected system behaviors                 │
└───────────────────────────────────────────────────────────────────────────────┘
                                      ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│ 3. ACTIONS (HOW - step-by-step operations, component-agnostic)                │
│    Atomic behavioral steps within a UseCase                                   │
│    Define intent and logic without referencing frameworks or components       │
│    Example: validate.input → hash.password → insert.db → emit.event           │
│    Form the blueprint that maps directly to Strategies                        │
└───────────────────────────────────────────────────────────────────────────────┘
                                      ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│ 4. STRATEGIES (HOW IMPLEMENTED - technology-agnostic patterns)                │
│    Examples: comms.http.rest, auth.jwt, data-store.sql    │
│    Format: {category}.{strategy_name}[.{specific_standard}]                   │
│    Define reusable design patterns for Actions                                │
└───────────────────────────────────────────────────────────────────────────────┘
                                      ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│ 5. COMPONENT TYPES (WHERE - abstract runtime environments)                    │
│    Examples: api, web, mobile, worker, queue, dbt, cache                      │
│    Define the "place" where code executes and strategies are realized         │
└───────────────────────────────────────────────────────────────────────────────┘
                                      ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│ 6. COMPONENTS (WHAT IMPLEMENTS - concrete runtime implementations)            │
│    Format: {component_type}-{implementation}                                  │
│    Examples: api-nest, api-go, web-angular, mobile-flutter                    │
│    Declare which strategies they implement and how                            │
└───────────────────────────────────────────────────────────────────────────────┘
                                      ▼
┌───────────────────────────────────────────────────────────────────────────────┐
│ 7. MODULES (FEATURES - cross-functional business capabilities)                │
│    Format: tm-{module_name}                                                   │
│    Examples: tm-auth, tm-user, tm-feature-flags, tm-a-b-testing               │
│    Aggregate concepts, use cases, actions, and strategies across components   │
│    Declare required strategies, component types, and dependencies             │
└───────────────────────────────────────────────────────────────────────────────┘
```

---

## Layer 1: User Stories

**Definition:** Business intent describing WHAT the system should do from a stakeholder perspective.

**Format:** Natural language requirements following user story format:
- "As a [role], I want [feature], so that [benefit]"
- Acceptance criteria (Given/When/Then format)
- Success metrics

**Storage:** PRD files (`prd/project.md`, `prd/features/{FEAT-number}/feature.md`)

**Example:**
```
User Story: Password Reset Flow
As a user who forgot their password,
I want to receive a password reset email,
So that I can regain access to my account without contacting support.

Acceptance Criteria:
- User can request password reset via email
- Reset link expires after 1 hour
- Reset link is single-use
- User receives confirmation after successful reset
```

**AI Behavior:**
- Read user stories from PRD files before implementing features
- Validate that implementation matches acceptance criteria
- Break complex user stories into use cases
- Identify missing or unclear requirements

---

## Layer 2: Use Cases

**Definition:** Scenario-driven behavioral flows that describe WHAT happens in the system.

**Format:** Step-by-step flow describing:
- Pre-conditions
- Actor actions
- System responses
- Post-conditions
- Alternative flows (error cases)

**Storage:** Design documents (`prd/features/{FEAT-number}/feature.design.md`)

**Example:**
```
Use Case: Request Password Reset

Pre-conditions:
- User has registered account with verified email

Main Flow:
1. User navigates to "Forgot Password" page
2. User enters email address
3. System validates email format
4. System checks if email exists in database
5. System generates unique reset token with 1-hour expiration
6. System sends email with reset link containing token
7. System displays "Check your email" confirmation message

Alternative Flows:
- 3a. Email format invalid → Display validation error
- 4a. Email not found → Display generic success message (security)
- 6a. Email service fails → Log error, display "Try again later"
```

**AI Behavior:**
- Expand user stories into detailed use cases
- Identify all alternative flows and edge cases
- Map use cases to required actions
- Document system state changes

**Journeys (FEAT-012):** a `thonnas-journeys.json` declares an actor-initiated journey as one or
more UseCase Names in its `use_case_ids` array — the same Names carried by the `@usecase
{Name}@{version} [{uuid}]` traceability tag below (bare Name only; version/uuid aren't part of
the match). `thonnas journeys validate`/`journeys impact` cross-reference a journey's
`use_case_ids` against `@usecase` tags in its `owned_paths` — there is no separate,
journey-specific annotation. A journey step may carry its own `use_case_ids` (a subset of the journey's), and each
UseCase belongs to one business domain (e.g. `user-management`, `ecommerce`), declared on the UseCase and mirrored in
the journeys file's optional `use_cases` map; domain is never a journey or annotation property (FEAT-015).

---

## Layer 3: Actions

**Definition:** Atomic, component-agnostic operations that describe HOW the system behaves step-by-step.

**Format:** Technology-neutral behavioral descriptions:
- `validate.{field}` - Validate input data
- `hash.{data}` - Hash sensitive data
- `insert.{entity}` - Create database record
- `emit.{event}` - Publish event
- `send.{notification}` - Send message

**Storage:** Design documents and module specifications

**Example:**
```
Use Case: Request Password Reset
Actions:
1. validate.email → Check email format (RFC 5322)
2. query.user-by-email → Fetch user record
3. generate.reset-token → Create secure random token
4. insert.reset-token → Store token with expiration
5. send.email-notification → Send reset email
6. emit.password-reset-requested → Publish event for audit
```

**AI Behavior:**
- Break use cases into atomic actions
- Keep actions technology-neutral
- Map actions to strategies (next layer)
- Identify reusable action patterns

---

## Layer 4: Strategies

**Definition:** Technology-agnostic design patterns that define HOW actions are implemented.

**Format:** `{category}.{strategy_name}[.{specific_standard}]`

**Naming Convention:**
- Lowercase with periods as separators
- Hierarchical (general → specific)
- Technology-neutral names

**Examples:**
- `comms.http.rest` - REST API design pattern
- `auth.jwt` - JWT-based authentication
- `auth.oauth2` - OAuth 2.0 authentication
- `data-store.sql` - SQL database storage
- `storage.document` - NoSQL database storage
- `client-message-push` - Server-initiated messages to clients
- `scheduled-job` - Time-based task execution
- `workflow-orchestration` - Durable workflow management

**Strategy Metadata:**
- **Purpose:** What problem does this strategy solve?
- **When to use:** Scenarios where this strategy fits
- **When NOT to use:** Anti-patterns and limitations
- **Required capabilities:** What the implementing component must support
- **Component implementations:** Which components implement this strategy

**Storage:** 
- Strategy metadata: `.thonnas/spec/strategies/` (JSON files)
- Implementation guides: `.rulesync/strategies/` (MDC files)

**Example:**
```json
{
  "key": "auth.jwt",
  "name": "JWT Authentication Strategy",
  "category": "auth",
  "purpose": "Stateless authentication using JSON Web Tokens",
  "when_to_use": [
    "Stateless authentication required",
    "Horizontal scaling needed",
    "Mobile/SPA clients",
    "Microservices architecture"
  ],
  "when_not_to_use": [
    "Need to revoke tokens immediately",
    "Sessions require server-side state",
    "Regulatory compliance requires server-side control"
  ],
  "required_capabilities": [
    "Token generation (sign)",
    "Token validation (verify)",
    "Token refresh mechanism",
    "Secure secret management"
  ],
  "implemented_by": [
    "api-nest (via Passport.js + @nestjs/jwt)",
    "api-go (via golang-jwt/jwt)"
  ]
}
```

**AI Behavior:**
- Map actions to strategies (e.g., `hash.password` → `auth.jwt`)
- Select strategies based on requirements and constraints
- Validate strategy compatibility with existing components
- Warn if strategy requirements aren't met

---

## Layer 5: Component Types

**Definition:** Abstract runtime environments that define WHERE code executes.

**Format:** Single lowercase word (e.g., `api`, `web`, `mobile`, `queue`)

**Purpose:**
- Group similar runtime environments
- Enable strategy-to-implementation mapping
- Support component substitution (e.g., swap api-nest for api-go)

**Common Component Types:**

| Component Type | Purpose | Examples |
|----------------|---------|----------|
| `api` | Backend HTTP API server | api-nest, api-go, api-rust |
| `web` | Frontend web application | web-angular, web-react, web-vue |
| `mobile` | Native mobile application | mobile-flutter, mobile-react-native |
| `queue` | Message broker | queue-mqtt, queue-rabbitmq, queue-kafka |
| `dbt` | Database | dbt-mongo, dbt-postgres, dbt-mysql |
| `cache` | In-memory cache | cache-redis, cache-memcached |
| `worker-manager` | Workflow orchestration engine | worker-manager-temporal, worker-manager-airflow |
| `dashboard` | Observability UI | dashboard-temporal, dashboard-signoz |
| `dependency-manager` | Artifact registry | dependency-manager-verdaccio, dependency-manager-artifactory |
| `cicd` | CI/CD adapter (portable thonnas-cicd → runner config) | cicd-github-actions |

**Storage:** Component specifications (`.thonnas/spec/components/{key}.json`)

**AI Behavior:**
- Use component types to identify substitutable components
- Validate that selected component type can implement required strategies
- Warn when component type doesn't support required capabilities

---

## Layer 6: Components

**Definition:** Concrete technology implementations that define WHAT SPECIFICALLY implements the strategies.

**Format:** `{component_type}-{implementation}`

**Naming Rules:**
- Lowercase with hyphens
- Component type prefix (e.g., `api-`, `web-`, `dbt-`)
- Implementation suffix (e.g., `-nest`, `-go`, `-angular`)
- Folder name = Docker service name = Component key

**Examples:**
- `api-nest` - NestJS backend API (TypeScript, Node.js)
- `api-go` - Go backend API (Go, Gin framework)
- `web-angular` - Angular frontend (TypeScript, Angular 17+)
- `mobile-flutter` - Flutter mobile app (Dart, Flutter)
- `queue-mqtt` - Eclipse Mosquitto MQTT broker
- `dbt-mongo` - MongoDB database
- `dbt-postgres` - PostgreSQL database
- `cache-redis` - Redis cache
- `worker-manager-temporal` - Temporal workflow engine
- `dashboard-temporal` - Temporal Web UI
- `dependency-manager-verdaccio` - Verdaccio npm registry

**Component Metadata:**
- **Key**: Unique component identifier
- **Component Type**: Abstract environment type
- **Classification**: `core-thonnas`, `open-source`, `customer-specific`
- **Implements Strategies**: List of strategies this component supports
- **Installed Modules**: Modules currently installed in this component
- **AI Rules**: Paths to rule files for this component
- **Dependencies**: Other components this component requires

**Storage:** `.thonnas/spec/components/{key}.json`

**Example:**
```json
{
  "key": "api-nest",
  "component_type": "api",
  "classification": "core-thonnas",
  "strategies": [
    "comms.http.rest",
    "auth.jwt",
    "data-store.sql",
    "storage.document"
  ],
  "installed_modules": [
    "tm-auth",
    "tm-user",
    "tm-feature-flags",
    "tm-user-count"
  ],
  "ai_rules": [
    ".rulesync/global/thonnas-core.mdc",
    ".rulesync/components/api-nest.mdc",
    ".rulesync/strategies/comms.http.rest.mdc",
    ".rulesync/strategies/auth.jwt.mdc"
  ],
  "dependencies": {
    "dbt-mongo": "^1.0.0",
    "cache-redis": "^1.0.0"
  }
}
```

**AI Behavior:**
- Match strategies to components (e.g., need `comms.http.rest` → select `api-nest` or `api-go`)
- Validate component can implement all required strategies
- Check dependencies are satisfied
- Load appropriate AI rules for selected component
- Ensure folder name, service name, and component key are identical

---

## Layer 7: Modules

**Definition:** Cross-functional business capabilities that aggregate concepts, use cases, actions, and strategies across multiple components.

**Format:** `tm-{module_name}`

**Naming Rules:**
- All modules use `tm-` prefix (Thonnas Module)
- Lowercase with hyphens
- Business-domain names (e.g., `tm-auth`, `tm-user`, not `tm-nestjs-auth`)

**Examples:**
- `tm-auth` - Authentication and authorization
- `tm-user` - User management
- `tm-feature-flags` - Feature flag evaluation
- `tm-a-b-testing` - A/B testing and experiments
- `tm-user-count` - Real-time user presence tracking
- `tm-error-reporting` - Client error collection and reporting

**Module Metadata:**
- **Key**: Unique module identifier
- **Purpose**: Business capability this module provides
- **Required Strategies**: Strategies needed to implement this module
- **Required Component Types**: Types of components needed
- **Dependencies**: Other modules this module requires
- **Installation Targets**: Which components this module installs into

**Storage:** `.thonnas/spec/modules/{key}.json`

**Example:**
```json
{
  "key": "tm-auth",
  "purpose": "User authentication and authorization",
  "required_strategies": [
    "comms.http.rest",
    "auth.jwt",
    "data-store.sql"
  ],
  "required_component_types": ["api", "web"],
  "dependencies": {
    "tm-user": "^1.0.0"
  },
  "installs_into": {
    "api-nest": "api-nest/src/modules/tm-auth/",
    "web-angular": "web-angular/src/app/features/auth/"
  }
}
```

**Module Installation:**
- Modules are installed as diffs into component directories
- Module code lives inside component folders (e.g., `api-nest/src/modules/tm-auth/`)
- Modules are NOT separate deployable services
- Modules follow component-specific patterns (NestJS modules, Angular modules, etc.)

**AI Behavior:**
- Validate required strategies are available
- Check required component types exist in project
- Resolve module dependencies
- Generate installation diffs per component
- Follow component-specific patterns for module structure

---

## Naming Conventions Summary

### Strategies
**Format:** `{category}[.{subcategory}][.{specific}]`  
**Example:** `auth.jwt`, `storage.document`  
**Rules:** Lowercase, periods as separators, technology-neutral

### Component Types
**Format:** `{type}`  
**Example:** `api`, `web`, `mobile`, `queue`, `dbt`, `cache`  
**Rules:** Single lowercase word, no hyphens

### Components
**Format:** `{component_type}-{implementation}`  
**Example:** `api-nest`, `web-angular`, `dbt-mongo`  
**Rules:** Lowercase, hyphen separator, matches folder/service name

### Modules
**Format:** `tm-{module_name}`  
**Example:** `tm-auth`, `tm-user`, `tm-feature-flags`  
**Rules:** Lowercase, hyphen separator, prefix always `tm-`

---

## AI Reasoning Workflow

### When Implementing a New Feature:

**Step 1: Understand Business Intent (User Stories)**
- Read PRD files to understand WHAT needs to be built
- Identify acceptance criteria
- Clarify ambiguous requirements

**Step 2: Define Use Cases (Behavioral Flows)**
- Break user stories into specific scenarios
- Document main flow and alternative flows
- Identify system state changes

**Step 3: Identify Actions (Atomic Operations)**
- List step-by-step operations needed
- Keep actions technology-neutral
- Identify reusable patterns

**Step 4: Select Strategies (Design Patterns)**
- Map actions to strategies
- Consider existing strategies first (reuse over reinvention)
- Validate strategy compatibility with system

**Step 5: Choose Component Types (Abstract Environments)**
- Determine WHERE code needs to execute
- Example: Need `api` for backend, `web` for frontend, `mobile` for native app

**Step 6: Select Specific Components (Concrete Implementations)**
- Match strategies to available components
- Example: Need `comms.http.rest` → Can use `api-nest` or `api-go`
- Consider existing components in project (consistency)
- Load component-specific AI rules

**Step 7: Organize as Module (If Cross-Cutting)**
- If feature spans multiple components → Create module
- Define module dependencies
- Generate installation diffs per component

---

## Component Alignment Rules

### CRITICAL: The Alignment Principle

**Everything must align:**
1. **Folder name** = Component key (e.g., `api-nest/`)
2. **Docker service name** = Component key (e.g., `services: api-nest:`)
3. **Component spec file** = `{key}.json` (e.g., `.thonnas/spec/components/api-nest.json`)
4. **AI rules file** = `{key}.mdc` (e.g., `.rulesync/components/api-nest.mdc`)

**Example:**
```
Component Key: api-nest

Folder Structure:
  api-nest/                          ← Folder name matches key
  ├── src/
  ├── package.json
  └── Dockerfile

Docker Compose:
  services:
    api-nest:                         ← Service name matches key
      build: ./api-nest
      ports: ["3000:3000"]

Specifications:
  .thonnas/spec/components/api-nest.json   ← Spec file matches key

AI Rules:
  .rulesync/components/api-nest.mdc         ← Rule file matches key
```

### Why Alignment Matters

**For Diff-Based Packaging:**
- Diffs reference paths like `api-nest/src/modules/tm-auth/`
- If folder name is `api` but component is `api-nest` → Installation fails

**For AI Reasoning:**
- AI loads rules based on component key
- If rule file is `nestjs.mdc` but component is `api-nest` → AI can't find rules

**For Dependency Resolution:**
- Modules declare: `"requires": ["api-nest"]`
- System checks if `api-nest` exists (folder, service, spec)
- Misalignment → Dependency resolution fails

---

## Docker Compose Labels

All services in `docker-compose.yml` must have Thonnas labels:

```yaml
services:
  api-nest:
    labels:
      com.thonnas.component: "api-nest"
      com.thonnas.component-type: "api"
      com.thonnas.classification: "core-thonnas"
      com.thonnas.strategies: "comms.http.rest,auth.jwt"
```

**Purpose:**
- Enable runtime discovery of what's running
- Allow AI to query available components
- Support automated dependency validation

---

## Module Prefix Convention

### ALWAYS use `tm-` prefix, NEVER `tnm-`

**Correct:**
- `tm-auth`
- `tm-user`
- `tm-feature-flags`
- `tm-a-b-testing`

**Incorrect:**
- `tnm-auth` ❌
- `tnm-user` ❌
- `thonnas-auth` ❌
- `auth-module` ❌

**Rationale:**
- Consistent prefix across all modules
- Clear namespace for Thonnas marketplace
- Distinguishes modules from components

---

## Classification System

Components are classified into three categories:

### 1. `core-thonnas`
- Components built and maintained by Thonnas
- Examples: `api-nest`, `api-go`, `web-angular`, `mobile-flutter`
- Installable in any customer project
- Versioned and supported by Thonnas team

### 2. `open-source`
- Third-party open-source components
- Examples: `queue-mqtt`, `dbt-mongo`, `cache-redis`, `worker-manager-temporal`
- Wrapped with Thonnas specifications
- Configuration managed by Thonnas

### 3. `customer-specific`
- Custom components built by customers
- Not part of Thonnas marketplace
- Can use `tm-` modules but are not installable by other customers

---

## AI Agent Responsibilities

### When Reading Codebase

**DO:**
- Verify folder names match component keys
- Check docker-compose service names match component keys
- Validate module references use `tm-` prefix
- Load component-specific AI rules from `.rulesync/`
- Read PRD files before implementing features

**DON'T:**
- Assume folder name matches component name (verify!)
- Use technology names as component keys (e.g., "nestjs" instead of "api-nest")
- Mix `tm-` and `tnm-` prefixes
- Skip loading component specifications

### When Implementing Features

**DO:**
- Follow the 7-layer reasoning model (user stories → use cases → actions → strategies → component types → components → modules)
- Select strategies based on requirements, not technology preferences
- Validate strategy compatibility before generating code
- Follow component-specific patterns from AI rules
- Update component specifications when installing modules

**DON'T:**
- Jump straight to code without understanding strategies
- Choose technologies before understanding requirements
- Implement features without checking existing modules
- Create new components without component specifications

### When Installing Modules

**DO:**
- Check required strategies are available
- Validate required component types exist
- Resolve module dependencies
- Generate diffs following component structure
- Update component manifests

**DON'T:**
- Install modules into wrong component types
- Skip dependency validation
- Create modules as separate services (modules are code, not services)
- Use incorrect module prefix

---

## Common Anti-Patterns

### ❌ Anti-Pattern 1: Technology-First Thinking

**Wrong:**
```
"Let's use NestJS for the backend"
→ Implements features using NestJS-specific patterns
```

**Right:**
```
1. Understand requirements (user stories)
2. Identify use cases
3. Map to actions
4. Select strategies (e.g., comms.http.rest, auth.jwt)
5. Choose component (api-nest implements these strategies)
6. Implement using component-specific patterns
```

### ❌ Anti-Pattern 2: Misaligned Names

**Wrong:**
```
Folder: api/
Docker Service: api
Component Key: api-nest
```

**Right:**
```
Folder: api-nest/
Docker Service: api-nest
Component Key: api-nest
Component Spec: .thonnas/spec/components/api-nest.json
AI Rules: .rulesync/components/api-nest.mdc
```

### ❌ Anti-Pattern 3: Modules as Services

**Wrong:**
```
docker-compose.yml:
  services:
    tm-auth:  # ❌ Module as separate service
      build: ./tm-auth
```

**Right:**
```
api-nest/
  src/
    modules/
      tm-auth/  # ✅ Module inside component
```

### ❌ Anti-Pattern 4: Inconsistent Module Prefixes

**Wrong:**
```
tm-auth
tnm-user       ← Inconsistent prefix
thonnas-flags  ← Wrong format
```

**Right:**
```
tm-auth
tm-user
tm-feature-flags
```

---

## thonnas-package.json Format

**CRITICAL:** The `thonnas-package.json` file MUST be compatible with `package.json` format. This means:

### Correct Format

```json
{
  "name": "@thonnas/component-name",
  "version": "1.0.0",
  "description": "Component description",
  "dependencies": {
    "@thonnas/other-component": "^1.0.0"
  },
  "thonnas": {
    "package_type": "component",
    "key": "component-name",
    "component_type": "api",
    "classification": "core-thonnas",
    "language": "typescript",
    "implements_strategies": ["strategy.name"],
    "deployment": {
      "environments": ["development", "local"],
      "excluded_from": []
    }
  }
}
```

### Rules

1. **Dependencies at root level:** Use standard npm-style dependencies format (`"@thonnas/pkg": "^1.0.0"`), NOT nested `{ "components": [], "modules": [] }`

2. **Thonnas metadata in `thonnas` object:** All framework-specific fields go inside the `thonnas` nested object

3. **Thonnas dependencies vs npm dependencies:**
   - `thonnas-package.json` dependencies → Thonnas framework component dependencies (e.g., `@thonnas/ai-llm-thonnas`)
   - `package.json` dependencies → Third-party npm packages only (e.g., `lodash`, `express`)
   - Internal `@thonnas/*` packages should NOT be in `package.json` dependencies; use `peerDependencies` if needed for type hints

4. **Required `thonnas` fields:**
   - `package_type`: `"component"` or `"module"`
   - `key`: Component key matching folder name
   - `component_type`: The component type (e.g., `api`, `web`, `ai-llm`)
   - `classification`: `"core-thonnas"`, `"open-source"`, or `"customer-specific"`
   - `implements_strategies`: Array of strategy keys

### ❌ WRONG Format (DO NOT USE)

```json
{
  "name": "component-name",
  "type": "api",
  "strategies": ["strategy.name"],
  "dependencies": {
    "components": ["other-component"],
    "modules": []
  }
}
```

---

## Platform Requirements

### Shell Environment: Bash Required

**CRITICAL:** Thonnas requires a **bash-compatible shell** on all platforms. This ensures scripts work consistently across macOS, Linux, and Windows.

| Platform | Required Shell | Installation |
|----------|---------------|--------------|
| **macOS** | Built-in bash/zsh | No action needed |
| **Linux** | Built-in bash | No action needed |
| **Windows** | Git Bash (MSYS2) | Install with [Git for Windows](https://gitforwindows.org/) |

### Why Bash?

1. **Script Portability:** All Thonnas scripts (component scripts, hooks, build tools) are written as bash scripts
2. **Consistent Behavior:** Bash provides identical command semantics across all platforms
3. **Docker Compatibility:** Bash aligns with container environments where scripts ultimately run
4. **Reduced Complexity:** Single scripting target eliminates PowerShell/cmd.exe/bash fragmentation

### Windows-Specific Requirements

**Git Bash (MSYS2/MinGW):**
- Install via [Git for Windows](https://gitforwindows.org/) which includes Git Bash
- Run all `thonnas` CLI commands from Git Bash, not PowerShell or cmd.exe
- Configure your IDE terminal to use Git Bash as the default shell

**Known Issue - MSYS Path Conversion:**

When running Docker commands from Git Bash, MSYS automatically converts Unix-style paths to Windows paths:
- `/database` becomes `C:/Program Files/Git/database`
- This breaks Docker exec commands that pass path-like arguments

**Solution:** Set `MSYS_NO_PATHCONV=1` before Docker commands:

```bash
# Option 1: Per-command prefix
MSYS_NO_PATHCONV=1 docker exec mongodb mongosh --eval 'db.runCommand({ping:1})'

# Option 2: Add to ~/.bashrc (recommended)
export MSYS_NO_PATHCONV=1
```

The `thonnas doctor` command (FEAT-012) will detect Git Bash on Windows and warn about this issue.

### thonnas doctor Validation

The `thonnas doctor` command validates platform requirements:

```bash
$ thonnas doctor --core

✓ Platform Requirements
  ✓ Shell: bash 5.2.15 (Git Bash on Windows)
  ✓ MSYS_NO_PATHCONV: enabled
  ✓ Docker: accessible from current shell
```

### AI Agent Behavior

When generating scripts or build commands:

1. **Always use bash syntax** - Never generate PowerShell or cmd.exe commands
2. **Use Unix paths** - Forward slashes (`/`), not backslashes
3. **Assume bash builtins** - `[[ ]]`, `$()`, arrays, etc. are available
4. **Document Windows caveats** - Note MSYS path conversion issues where relevant

---

## Summary

**The Thonnas Core Model provides:**

1. **Structured Reasoning:** 7 layers from business intent to implementation
2. **Technology Neutrality:** Strategies before components
3. **Composability:** Modules that work across components
4. **Consistency:** Strict naming and alignment conventions
5. **AI-Friendly:** Clear metadata for automated reasoning

**Key Principles:**

✅ **Alignment:** Folder name = Service name = Component key 
✅ **Prefix Convention:** All marketplace modules use `tm-`, custom local modules do not need this prefix
✅ **Strategy-First:** Select strategies based on requirements  
✅ **Module as Code:** Modules are installed into components, not separate services  
✅ **Classification:** Label components as core-thonnas, open-source, or customer-specific

**For AI Agents:** Always start with user stories, reason through the layers, validate alignment, and generate code following component-specific patterns. When in doubt, refer to component specifications and AI rules.
