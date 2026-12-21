# cli-node-thonnas-cli: Task Review Checklist

Review the task file for Thonnas CLI tool compliance: library reuse, command patterns, AI provider integration, discovery utilities, and codebase overlap prevention.

**This review only fires when `cli-node-thonnas-cli` is in `components_affected`.**

**This review prompt is self-contained.** All rules and checklists are embedded here — do not reference external files.

---

## Codebase Overlap Prevention (CRITICAL)

Before accepting any task plan, the reviewer MUST scan existing code for overlap. The CLI codebase has extensive shared utilities in `src/lib/` and existing commands in `src/commands/` — tasks that duplicate existing functionality waste effort and create maintenance burden.

### Required Exploration

**Scan `src/lib/` for existing utilities that tasks might duplicate:**

- `discovery.ts` — `discoverComponents()`, `discoverModules()`, `discoverAll()`, `discoverComponentsWithModule()`, `validateModuleDependencies()`. Any task proposing new discovery logic MUST compose these functions.
- `package-generator.ts` — `PackageGenerator` with `generatePackage()`, `generateDistArtifacts()`. Any task creating component packages must use or extend this, not recreate it.
- `module-package-generator.ts` — `ModulePackageGenerator` with `generatePackage()`, `createTarball()`, `generateDistArtifacts()`, `fromDiscoveredModule()`. Any task creating module packages must use or extend this.
- `package-validator.ts` — `PackageValidator` with extensible validation rules. Any task adding validation must register rules here, not build a separate validator.
- `external-reference-finder.ts` — `ExternalReferenceFinder` for scanning files outside a component. Any task scanning for external references must reuse this.
- `module-remover.ts` — `ModuleRemover` for AI-powered tm-module removal from wiring files. Any task removing modules must use this, not create a new remover.
- `ai-module-wiring-extractor.ts` — `AIModuleWiringExtractor` for AI-assisted wiring patch extraction via `HostWiringAiProvider`.
- `src/lib/ai-provider-host/` — host AI integration: `HostPatchMerger`, `hostGenerate`, `runtime-loader`, `ai-ready.ts`, `init-bootstrap.ts`. Any task invoking AI merge or prompts must compose these — not recreate provider factories.
- `mode-guard.ts` — `ModeGuard` for workspace/project mode enforcement.
- `output-formatter.ts` — `OutputFormatter` for text/JSON output modes.
- `command-base.ts` — `CommandBase` for shared command patterns.
- `config-manager.ts` — `ConfigManager` for preferences and configuration.
- `patch-applier.ts` — `PatchApplier` for applying patches with AI-assisted merge.
- `types.ts` — Shared types including `AIUseCase`, `AIProvidersConfig`, `ThonnasPackage`.

**Scan `src/commands/` for existing command patterns that new commands should follow:**

- `component/init.ts`, `component/extract.ts` — Phase 4 commands. New component commands should mirror their patterns (CommandBase extension, ModeGuard usage, error handling).
- `module/extract.ts` — Module extraction command. Check if new module commands duplicate its discovery logic.
- `module/create.ts` — Old create command (deprecated, pending DEP-1 removal). Do NOT modify this file. New code should not import from it — use shared `discovery.ts` interfaces instead.

### Checks

- [ ] **No utility reinvention**: Every task proposing new utility functions has been checked against `src/lib/` — the function or a composable primitive does not already exist
- [ ] **Library extension over creation**: Tasks that need new functionality extend existing lib files rather than creating parallel ones (e.g., add to `discovery.ts`, not create `module-discovery.ts`)
- [ ] **No duplicate AI integration**: Tasks use `HostPatchMerger` / `hostGenerate` / `runtime-loader` from `ai-provider-host/` — not ad-hoc provider classes or deleted `ai-providers/*` code
- [ ] **No duplicate validation**: New validation rules are registered in `PackageValidator`, not built as standalone validators
- [ ] **No duplicate discovery**: Discovery tasks compose `discoverAll()` or `discoverComponents()` + `discoverModules()` — not reimplementing filesystem scanning
- [ ] **Ai-ready guard**: Tasks that run live AI check `isAiReady()` / `.thonnas/ai-ready.json` before invoking host merge
- [ ] **No import from deprecated commands**: Tasks import shared types from `src/lib/` (e.g., `discovery.ts`, `types.ts`), NOT from `src/commands/module/create.ts` or other commands pending removal

**Flag as CRITICAL if:**
- A task creates a new file in `src/lib/` when an existing file already provides the needed functionality
- A task duplicates AI provider loading outside `ai-provider-host/runtime-loader.ts`
- A task imports types from a command file pending removal (`module/create.ts`)

**Flag as IMPORTANT if:**
- A task creates a new utility that could be a method on an existing class
- Discovery logic is reimplemented instead of composing existing functions
- A task doesn't specify how it uses `HostPatchMerger` / `hostGenerate` / `runtime-loader`

---

## Command Design Patterns (CRITICAL)

All CLI commands MUST follow the established command patterns from Phase 1-4.

### Checks

- [ ] **Extends CommandBase**: New commands extend `CommandBase` from `src/lib/command-base.ts`
- [ ] **ModeGuard enforcement**: Workspace-only commands call `ModeGuard.requireWorkspaceMode()`
- [ ] **OutputFormatter usage**: Output uses `OutputFormatter` for text/JSON modes — no raw `console.log`
- [ ] **Standard flags**: Commands support `--yes`, `--json`, `--quiet`, `--help` where applicable
- [ ] **Exit codes**: Commands set `process.exitCode = 1` on failure, 0 on success
- [ ] **Error handling**: Errors caught and formatted via `OutputFormatter.error()`
- [ ] **Dynamic imports**: Commands are imported dynamically in `thonnas.ts` (not eagerly loaded)
- [ ] **@intent comments**: New classes and functions include `@intent` comments

**Flag as CRITICAL if:**
- Commands don't extend CommandBase
- Workspace-only commands missing ModeGuard check
- Commands use raw console output instead of OutputFormatter

**Flag as IMPORTANT if:**
- Missing `--yes` or `--json` flag support
- Missing `@intent` comments
- Non-standard exit code handling

---

## AI Provider Integration (CRITICAL)

AI-powered operations MUST use the host provider lib contract (`ai-provider-host/`).

### Checks

- [ ] **Ai-ready gate**: Live AI paths check `isAiReady()` / `.thonnas/ai-ready.json` before merge or generate
- [ ] **Runtime load**: Provider code loads via `loadAiProviderRuntime()` — not static imports of deleted `ai-providers/*`
- [ ] **Patch merge**: Tier 3 uses `HostPatchMerger.mergePatch()`; runtime implements `merge` (and optional `validateMerge`)
- [ ] **Graceful degradation**: AI unavailability produces a warning and continues without the AI operation — never a hard failure (unless command explicitly requires AI)
- [ ] **Inline fallback**: `--ai-provider inline` defers to prompt bundles when host AI is not ready
- [ ] **ModuleRemover pattern**: Module removal uses `hostGenerate` with use-case strategy resolution from `thonnas-ai.json`
- [ ] **AIModuleWiringExtractor pattern**: Wiring extraction receives `HostWiringAiProvider` / `HostAiProvider`, not a legacy `AIProvider` instance

**Flag as CRITICAL if:**
- AI operations don't degrade gracefully (hard failure when AI unavailable and inline not requested)
- Provider resolution bypasses `ai-provider-host` (custom factory, direct LLM calls in commands)
- Tasks reference deleted files (`ai-provider.ts`, `ai-providers/*`, `AIProviderResolver`)

**Flag as IMPORTANT if:**
- Missing `--ai-provider inline` support for AI-powered commands that support deferral
- Progress indicators not shown during long-running AI operations

---

## Interface Compatibility (IMPORTANT)

When refactoring shared library classes, backward compatibility must be preserved for code pending removal.

### Checks

- [ ] **Backward compatibility**: Refactored methods preserve old signatures until DEP-1 removal phase
- [ ] **Type mapping documented**: When replacing interfaces (e.g., `ComponentModuleInfo` → `ModuleGeneratorInput`), the mapping between old and new fields is explicit
- [ ] **Converter functions**: Adapter/converter functions exist for callers migrating from old to new interfaces (e.g., `fromDiscoveredModule()`)
- [ ] **No breaking changes to create command**: `module/create.ts` and `component/create.ts` are not modified — they will be removed in DEP-1 phase

**Flag as CRITICAL if:**
- Refactoring breaks backward compatibility for code not yet removed
- Old commands are modified when they should be left alone for DEP-1

**Flag as IMPORTANT if:**
- Type mapping between old and new interfaces is not explicit
- Missing converter functions for interface migration

---

## Testing Patterns (IMPORTANT)

Unit tests for CLI commands MUST follow established patterns from Phase 2-4.

### Checks

- [ ] **Precise mock paths**: Test mocks use `endsWith()` or exact path equality — no substring-based predicates (L-29)
- [ ] **Module-scope mocks**: `jest.mock()` calls at module scope with `mockReset()` in `beforeEach` (L-11)
- [ ] **Library class mocks**: All lib dependencies mocked (PackageValidator, PackageGenerator, etc.) — not calling real implementations
- [ ] **ModeGuard mock**: ModeGuard mocked to not require actual config file
- [ ] **AI availability mock**: Tests include both "AI available" and "AI unavailable" scenarios
- [ ] **Additive tests**: New tests don't break existing test baseline (868 passed, 19 failed, 42 skipped)
- [ ] **Test file location**: Command tests in `src/commands/{group}/__tests__/`, lib tests in `src/lib/__tests__/`

**Flag as IMPORTANT if:**
- Mock strategy not specified for complex dependencies
- Missing "AI unavailable" test scenarios
- Substring-based mock predicates (violates L-29)

**Flag as NICE-TO-HAVE if:**
- Test count estimates not provided

---

## Findings Format

Report each finding as:

```markdown
### F-{number}: {Title}

**Severity:** CRITICAL | IMPORTANT | NICE-TO-HAVE
**Task:** {T-N.X}
**Description:** {what's wrong or missing}
**Recommendation:** {specific action to fix it}
```

