---
description: Navigate and understand the codebase structure, components, and architecture
---
# /explore - Codebase Navigation Command

Explore and understand the codebase structure, components, modules, strategies, and their relationships.

## Usage

```
/explore [topic]
```

Topics: `components`, `modules`, `strategies`, `architecture`, `config`, `infrastructure`, `database`, `db-migrate`, `ai`, `llm`, `ai-runner`, `cli`, `{component-name}`, or a free-form question.

## Execution Steps

### Step 1: Load Registries

Read ALL of the following:

1. **Component registry**: `.agents/memories/thonnas-component-registry.md`
2. **Module registry**: `.agents/memories/thonnas-module-registry.md`
3. **Strategy registry**: `.agents/memories/thonnas-strategy-registry.md`

### Step 2: Route by Topic

**If topic is `components`:**
- Summarize all components from the component registry
- Group by component type (api, web, mobile, dbt, cache, queue, etc.)
- Show strategies each implements

**If topic is `modules`:**
- Summarize all modules from the module registry
- Show which components each module is installed in
- Note cross-functional scope

**If topic is `strategies`:**
- Summarize strategy categories from the strategy registry
- Show which components implement each strategy
- Note any unimplemented strategies

**If topic is `architecture`:**
- Read `.thonnas/libs/arch-thonnas/.rulesync/rules/thonnas-core.md`
- Summarize the 7-layer model
- Explain the strategy-first approach
- Show how UseCases, Actions, Strategies, Modules, and Components relate

**If topic is a specific component name (e.g., `api-nest`):**
- Read the component's rule file: `components/{component}/.rulesync/rules/*.md`
- Read its `thonnas-package.json` for metadata
- List its modules (check `src/modules/tm-*/` or equivalent)
- Show its strategies, dependencies, and Docker service configuration
- List available lifecycle docs in `sdlc/`

**If topic is `config` or `infrastructure`:**
- **config-thonnas** (`components/config-thonnas`): Centralizes discovery, validation, and resolution of `thonnas-config.json` / `thonnas-secrets.json` across all components. Generates `.env` files. Read its rule file and `thonnas-package.json` for variable naming conventions (`{TYPE}_{NAME}_{VAR}`).
- **infra-cdk** (`components/infra-cdk`): AWS CDK provider that translates `thonnas-infra.json` into deployable stacks. Handles strategy resolution, dependency graphs, and plan/apply/destroy flows. Read its rule file for the 4-layer flow (collector->resolver->graph->emit).
- **infra-docker** (`components/infra-docker`): Root orchestration for all containerized services via Docker Compose include pattern. Each component owns its compose file.

**If topic is `database` or `db-migrate`:**
- **dbmigrate-thonnas** (`components/dbmigrate-thonnas`): Component-agnostic database migration orchestrator. Discovers `thonnas-db.json`, plans/runs migrations, handles rollbacks, init scripts, and seeding across all database components. Read `components/dbmigrate-thonnas/docs/db-migrate.md` for full architecture and CLI commands.
- **dbt-postgres** (`components/dbt-postgres`): PostgreSQL relational database (ACID, complex queries, analytics).
- **dbt-mongo** (`components/dbt-mongo`): MongoDB document database (flexible schema, nested documents).

**If topic is `ai` or `llm` or `ai-runner`:**
- **ai-llm-thonnas** (`components/ai-llm-thonnas`): Core LLM interfaces, factory pattern, and utilities. Defines the `LLMProvider` contract. Use `LLMProviderFactory.create()` (never direct instantiation) and `LLMPromptExecutor` for retry logic.
- **ai-llm-ollama** (`components/ai-llm-ollama`): Ollama provider for local inference. No native rule support -- requires context injection. Check `isOllamaAvailable()` before generate.
- **ai-llm-cursor-cli** (`components/ai-llm-cursor-cli`): Cursor CLI provider for cloud inference via Docker. HAS native rule support -- loads `.cursor/rules/`. Check `isCursorCliAvailable()` before generate.
- **ai-runner-thonnas** (`components/ai-runner-thonnas`): Skill execution engine that discovers, triggers, and runs AI-powered skill modules based on file changes. Development-only. Skills live in `src/modules/tm-*/` with `thonnas-skill.json`, `skill.ts`, and `instructions.md`.

**If topic is `cli`:**
- Check `components/cli-node-thonnas-cli` for the Thonnas CLI tool
- Read its `thonnas-package.json` and any docs in `docs/`
- The CLI provides commands like `thonnas config resolve`, `thonnas db-migrate`, `thonnas validate`, `thonnas doctor`

**If topic is a free-form question:**
- Use registries and architecture docs to answer
- Read specific component files as needed
- Navigate code to find implementations

### Step 3: Present Findings

- Use clear headings and structure
- Include file paths for deeper exploration
- Suggest relevant lifecycle commands for next steps
- Note any gaps or areas that need documentation

## What This Command Does NOT Do

- Does not modify any files
- Does not create feature documentation
- Does not replace `/plan-arch` for architecture design
- Does not modify lifecycle state

