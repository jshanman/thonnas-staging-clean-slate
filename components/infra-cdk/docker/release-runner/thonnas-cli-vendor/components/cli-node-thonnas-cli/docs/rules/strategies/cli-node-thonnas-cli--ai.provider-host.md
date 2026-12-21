# Strategy: ai.provider-host — cli-node-thonnas-cli

## Overview

`ai.provider-host` defines how the Thonnas CLI bootstraps and invokes **host-side
AI providers** as `lib` packages (`lib_type: "ai-provider"`) — independent of any
installable `ai-llm-*` component. This resolves the chicken-and-egg problem where
AI was needed for patch merges before components could be installed.

The CLI is **provider-agnostic**: it interacts with every backend only through a
generic contract. The single hardcoded seam is the temporary selectable-provider
list shown during `thonnas init`.

## Contract Surface (owned by the CLI)

| Concern | Artifact |
|---|---|
| Manifest block | `thonnas.ai_provider` in a lib `thonnas-package.json` |
| Runtime API | `AiProviderRuntime` (`merge`, `prompt?`, `isAvailable`) via `runtime_entry` |
| Init bootstrap | `init_hook` (spawned subprocess) + declarative `inputs[]` |
| Rules ingestion | `rules_format`: `cursor` \| `agentsmd` \| `claudemd` \| `prompt-prefix` |
| Capabilities | `thonnas-ai.json` — `providers.models` + `providers.strategies` |
| Consumer intent | `use_cases[*].ideal_model_strategy` (ordered strategy names) |

TypeScript definitions live in `src/lib/ai-provider-host/`.

## Capability & Strategy Model

A provider lib declares concrete `models` (with `cost`/`quality`/`source`) and
named `strategies` (ordered `{model, temperature}` fallbacks). Consumers
reference **strategy names only** (e.g. `architecture`, `high-thinking`,
`balanced`, `fast-coding`), never concrete models. The CLI resolves
`use case → strategy → model` at call time.

When resolving, the CLI may pass an optional `isModelAvailable(model)` probe
(from `runtime.isAvailable(model)`). Unavailable strategy steps are skipped;
fallthrough continues to later steps, then the provider's `default_model`.
Providers that declare models in `thonnas-ai.json` that are not installed locally
(e.g. Ollama tags) therefore do not hard-fail — hosts need not pull every listed
model. Failure artifacts for Tier-3/4 merges are written under
`.thonnas/tmp/ai-merge-failures/` with a `Logger.error` path for smoke diagnosis.

### Tier-4 validation statuses

| Status | Meaning |
|---|---|
| `pass` | Apply the Tier-3 merge as-is |
| `fail-fixable` + `correctedContent` | Auto-apply the full-file correction |
| `fail-critical` (no usable correction) | Reject the merge |

Prefer `fail-fixable` when a complete corrected file is known (e.g. restore
stacked imports the Tier-3 merge dropped). `fail-critical` is only for unrepairable
cases. If a model returns `fail-critical` with non-empty `correctedContent`, the
CLI remaps that to the auto-fix path.

### `@thonnas/*` lib resolution

Provider runtimes may `require('@thonnas/ai-provider-core')` (and other Thonnas
libs). Those packages are installed as **siblings** under `.thonnas/libs/{key}`,
not under `{provider}/node_modules`. `loadAiProviderRuntime` registers a scoped
`module.registerHooks` resolve for the duration of the load, then deregisters it.
`installLibDependencies` (init bootstrap) and the normal install graph both place
lib deps as siblings; nested `node_modules` copies are removed on install.

### Call timeouts + debug

Provider `thonnas-ai.json` may declare `providers.call_timeout_secs` and optional
per-model `call_timeout_secs`. Resolution: explicit override / `THONNAS_CALL_TIMEOUT_SECS`
→ model → provider → CLI default **180**. Transports abort hung Cursor/Claude spawns
and Ollama HTTP generates. `thonnas --debug` (or `THONNAS_DEBUG` / `THONNAS_AI_DEBUG`)
writes in-flight request/response trails under `.thonnas/tmp/ai-debug/`. Log level
is applied in Commander `preAction` / `CommandBase` so `--debug` is active during
the command (not only after `parse()`). Failure artifacts under
`.thonnas/tmp/ai-merge-failures/` remain always-on.

## Schemas

- `src/config/schemas/thonnas-package.schema.json` — `thonnas.ai_provider` block
- `src/config/schemas/thonnas-ai.schema.json` — provider capability document
- `src/config/schemas/thonnas-ai-use-cases.schema.json` — consumer intent mapping

## Inputs & Secrets

`inputs[]` are collected at `thonnas init` (precedence: env → `--input` → prompt).
`secret: true` values are written to a gitignored `.thonnas` env file; non-secret
values may persist to committed CLI preferences. The config subsystem is **not**
involved in AI input collection.

---

*Implemented incrementally per `project/features/ai-provider-libs/feature.design.md`.*

