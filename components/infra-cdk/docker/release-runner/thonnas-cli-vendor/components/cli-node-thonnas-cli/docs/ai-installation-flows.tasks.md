# AI-Assisted Install & Component Install Tasks

## Overview

Implement the shared AI merge pipeline for `thonnas install` (root package install) and `thonnas component install`. Both commands should reuse a common prompt/response framework, support model-specific overrides (e.g., cursor-sonnet vs codellama), and ship E2E coverage using Codellama via Ollama. The work builds on Phase 6 deliverables but focuses on closing the remaining gaps for Tier 3/Tier 4 merge handling outside the module installer.

**Related Files:**
- `components/cli-node-thonnas-cli/src/lib/patch-applier.ts`
- `components/cli-node-thonnas-cli/src/commands/install.ts`
- `components/cli-node-thonnas-cli/src/commands/component/install.ts`
- `components/cli-node-thonnas-cli/src/lib/ai-provider-host/`
- `components/cli-node-thonnas-cli/test/e2e/*.test.ts`

**Prereqs:** Phase 6 AI provider infrastructure (Cursor/Ollama adapters), module-install AI merger, component-create AI remover.

---

## Phase 1 – Shared AI Prompt & Response Utilities

### 1.1 Prompt Builder Library
- [x] Create `src/lib/ai/prompt-builder.ts`.
- [x] Define prompt templates keyed by use case (`module_install_patch`, `component_install_patch`, `install_patch_review`, etc.).
- [x] Support per-provider overrides (cursor-sonnet, cursor-gpt4o, codellama, deepseek).
- [x] Allow contextual metadata (component name, language, wiring file hints, user customizations).
- [x] Add unit tests covering template selection and variable substitution. (See `test/unit/prompt-override-model-extraction.test.ts`)

### 1.2 Response Parser Library
- [x] Create `src/lib/ai/response-parser.ts`.
- [x] Parse standard JSON responses (`action`, `confidence`, `filesWritten`, `reasoning`).
- [x] Handle provider quirks (Cursor sometimes wraps in markdown, Codellama adds explanations).
- [x] Validate confidence thresholds, file references, and required fields.
- [x] Provide helpers for “apply patch”, “apply content”, “skip” results.
- [ ] Add unit tests per provider/model scenario (well-formed, malformed, low-confidence).

### 1.3 Sandboxed Writer Enhancements
- [ ] Extend `SafeSandboxedWriter` to support multiple files + binary safe writes.
- [ ] Add cleanup helpers for E2E tests.
- [ ] Document usage in README/notes.

---

## Phase 2 – PatchApplier Integration

### 2.1 Command Wiring
- [x] Update `src/commands/install.ts` to pass AI provider options into `PatchApplier`.
- [x] Mirror the same capability in `src/commands/component/install.ts`.
- [x] Add CLI flags (`--ai-provider`, `--ai-skip`) for both commands.
- [x] Ensure defaults come from `thonnas-package.json` or env vars when not specified.

### 2.2 PatchApplier Tier 3 Hook
- [x] Replace “Requires AI assistance” fallback with actual invocation of the prompt builder + AI provider.
- [x] Use response parser to drive `apply-patch` vs `apply-content`.
- [x] Write AI-generated files via sandbox writer and move into place atomically.
- [x] Record confidence + reasoning in OperationTracker / transaction logs.
- [x] Respect `--ai-skip` to fall back to “manual required” behavior.

### 2.3 Tier 4 Review
- [x] Add optional AI validation pass (reuse module-install logic) after Tier 3 for both commands.
- [x] Expose `--skip-ai-validation` to match module installer behavior.
- [x] Surface validation reports/warnings to the user.

### 2.4 Telemetry & Logging
- [x] Standardize logging format (`🤖 Tier 3`, `🛡 Tier 4`) so E2E tests can assert on output.
- [ ] Emit AI provider/model name + confidence summary at the end of each install.
- [ ] Update transaction logs to include AI merge metadata.

---

## Phase 3 – E2E Coverage (Codellama)

### 3.1 Test Workspace Setup
- [x] Add helper to detect Ollama availability + skip tests with a clear warning if absent. (`test/e2e/helpers/ollama-availability.ts`; used by `module-install-ai-merge.test.ts`, `install-command-ai-merge.test.ts`)

### 3.2 `thonnas install` AI E2E
- [x] Create `test/e2e/install-command-ai-merge.test.ts`.
- [x] Scenario: root install with conflicting patch (e.g., docker-compose override).
- [x] Assert outputs show Tier 3/Tier 4 success, confirm files merged correctly.
- [ ] Support both mock provider (fast CI) and real Codellama (manual verification).

### 3.3 `thonnas component install` AI E2E
- [x] Create `test/e2e/component-install-ai-merge.test.ts`. (Covered via shared `install-command-ai-merge.test.ts` suite exercising both commands.)
- [x] Scenario: component-level install hitting AI path (different from module installer).
- [x] Same assertions as above (logs + file diff).

### 3.4 Retry & Failure Scenarios
- [ ] Add integration tests to cover low-confidence responses (should fall back or prompt).
- [ ] Add E2E test verifying `--ai-skip` bypasses AI and leaves conflict markers.

---

## Phase 4 – Documentation & Rules

### 4.1 CLI Docs
- [x] Update CLI README / `notes.md` with new AI flags and workflow.
- [x] Document provider/model override syntax (`cursor-sonnet`, `ollama-codellama:7b`, etc.).

### 4.2 Cursor/Ollama Setup Guide
- [ ] Add/refresh `.cursor/rules/thonnas-cli-watch.mdc` (even if we’re using Docker, describe how to run the CLI provider).
- [ ] Document Windows vs macOS/Linux instructions (Docker vs direct).

### 4.3 Phase 6 Doc Sync
- [x] Update Phase 6 tasks/verification to reflect new implementation path (no file-watch, CLI provider instead).
- [x] Link to new prompt/response libs for future reuse (Phase 10, etc.).

---

## Success Criteria
- [ ] `thonnas install` and `thonnas component install` successfully auto-merge AI conflicts using the shared pipeline.
- [ ] AI prompts/responses are model-aware with override hooks.
- [ ] Sandboxed writer ensures safe file output and cleanup.
- [ ] E2E tests (mock + Codellama) cover both commands.
- [ ] Phase 6 documentation reflects the updated strategy.



