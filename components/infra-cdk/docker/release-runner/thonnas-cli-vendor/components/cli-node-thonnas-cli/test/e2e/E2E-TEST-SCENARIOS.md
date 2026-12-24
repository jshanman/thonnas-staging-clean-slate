# E2E Test Scenarios — Tiered Patch Application & Host AI Merge

## Overview

E2E and integration tests validate patch application through `PatchApplier` and the **host AI provider** path (`HostPatchMerger` → installed lib `runtime.merge` / optional `runtime.validateMerge`). The legacy `AIProvider.analyzePatch` / `validateMerge` interface was removed.

**Tiered strategy:** `git apply` → `git apply --3way` → host AI merge (Tier 3) → optional validation (Tier 4) → inline prompt deferral when AI is not ready.

---

## Scenario mapping (current tests)

| Scenario | What it proves | Primary test(s) |
|----------|----------------|-----------------|
| Clean patch (git apply) | Tier 1 succeeds; AI not invoked | `module-install-ai-merge.test.ts`, `install-command-ai-merge.test.ts` |
| Simple conflict → AI merge | Tier 3 `HostPatchMerger`; user code preserved | `module-install-ai-merge.test.ts`, `install-command-ai-merge.test.ts` |
| Stacked wiring baseline drift | Later patch fails mechanical apply; host merge resolves | `pb-buddy-stacked-wiring.e2e.test.ts`, `src/lib/__tests__/pb-buddy-stacked-wiring.test.ts` |
| Live Ollama merge (opt-in) | Real runtime against local model | `patch-merge-verify-live.e2e.test.ts`, `module-install-ai-merge.test.ts` |
| Mock host runtime (CI) | Deterministic `runtime.merge` without Ollama | `install-command-ai-merge.test.ts` (mock lib bootstrap), `patch-applier-host-merge.test.ts` |
| Module extract + inline AI | Extract defers wiring; host or inline paths | `module-extract-full-flow.e2e.test.ts` |
| Wiring removal | `hostGenerate` / module build AI path | `module-wiring-removal-ai.e2e.test.ts` |
| Transaction rollback on failed install | Install rolls back on patch failure | `transaction-rollback.test.ts` |

---

## Host AI workflow (Tier 3 / Tier 4)

1. `PatchApplier` detects mechanical merge failure.
2. If `isAiReady()` and host merge enabled → `HostPatchMerger.mergePatch()`.
3. Merger loads `AiProviderRuntime` from `.thonnas/libs/{provider}` via `runtime-loader.ts`.
4. Runtime `merge()` writes merged content via `SafeSandboxedWriter` sandbox; CLI promotes to target path.
5. Optional Tier 4: `runtime.validateMerge()` or prompt-based validation (`host-patch-validation.ts`).
6. If AI not ready → `--ai-provider inline` writes prompt bundles under `.thonnas/` for manual/agent completion.

**Assertions in E2E tests:**
- Tier markers in CLI output (`Tier 3`, `Tier 4`) where applicable
- Final file content matches expected merge
- `patch_results` / transaction metadata when `--json` is used
- Ollama-live tests skip cleanly when `ollama-availability.ts` probes fail

---

## Running tests

```bash
# All E2E (most suites skip unless RUN_E2E_TESTS=true)
RUN_E2E_TESTS=true npm run test:e2e

# Critical AI merge (mock lib — no Ollama)
RUN_E2E_TESTS=true npm test -- test/e2e/install-command-ai-merge.test.ts

# Live Ollama (optional)
RUN_E2E_TESTS=true OLLAMA_MODEL=codellama:7b npm test -- test/e2e/module-install-ai-merge.test.ts
```

See `test/e2e/README.md` for the full catalog.

---

## Removed legacy coverage

The following exercised the deleted `src/lib/ai-provider.ts` stack and were removed:

- `full-workflow.test.ts` (ConfigurableMockAIProvider)
- `basic-install.test.ts`, `models/codellama-7b.test.ts`, `models/deepseek-coder-6.7b.test.ts` (OllamaAIProvider + `analyzePatch`)
- `real-ai-workflow.test.ts`
- `test/e2e/helpers/configurable-mock-ai-provider.ts`, `ollama-ai-provider.ts`

Equivalent behavior is covered by host-runtime tests listed above.

