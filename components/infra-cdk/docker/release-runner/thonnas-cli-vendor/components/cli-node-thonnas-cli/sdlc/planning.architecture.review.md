# cli-node-thonnas-cli: Architecture Review Checklist

Review the `feature.design.md` for Thonnas CLI tool architecture compliance: library layering, command patterns, AI integration design, and codebase overlap prevention.

**This review only fires when `cli-node-thonnas-cli` is in `components_affected`.**

**This review prompt is self-contained.** All rules and checklists are embedded here — do not reference external files.

---

## Codebase Overlap Prevention (CRITICAL)

Before accepting any architecture design, the reviewer MUST verify that proposed classes, utilities, and abstractions do not duplicate what already exists in the CLI codebase. The `src/lib/` directory has grown to 46+ files with extensive shared infrastructure.

### Required Exploration

**Scan `src/lib/` to verify proposed designs don't overlap existing code:**

- **Discovery layer**: `discovery.ts` provides `discoverComponents()`, `discoverModules()`, `discoverAll()`, `discoverComponentsWithModule()`, `validateModuleDependencies()`, plus `DiscoveredComponent`, `DiscoveredModule`, `DiscoveredItem` interfaces. Any design proposing component/module discovery must compose these, not introduce parallel discovery mechanisms.
- **Package generation layer**: `package-generator.ts` (`PackageGenerator`) and `module-package-generator.ts` (`ModulePackageGenerator`) handle artifact creation for components and modules respectively. Both have `generateDistArtifacts()` (text-only) and full package methods. Designs proposing new artifact generation must extend these classes or add methods to them.
- **Validation layer**: `package-validator.ts` (`PackageValidator`) uses extensible rule registration. Designs requiring new validation should add rules here, not create separate validators.
- **AI integration layer**: `src/lib/ai-provider-host/` — `runtime-loader.ts`, `host-merge.ts` (`HostPatchMerger`), `host-generate.ts`, `ai-ready.ts`, `capability.ts`, `init-bootstrap.ts`. Provider libs (`lib_type: "ai-provider"`) live under `.thonnas/libs/` and expose `AiProviderRuntime` (`merge`, optional `prompt` / `validateMerge`, `isAvailable`). See `docs/rules/strategies/cli-node-thonnas-cli--ai.provider-host.md`.
- **AI operation layer**: `module-remover.ts` (module removal via `hostGenerate`), `ai-module-wiring-extractor.ts` (wiring extraction via `HostWiringAiProvider`). Both resolve the active provider from `.thonnas/ai-ready.json` and installed lib runtimes — not ad-hoc factories.
- **Shared command infrastructure**: `command-base.ts`, `mode-guard.ts`, `output-formatter.ts`, `config-manager.ts`. All commands extend `CommandBase` and use these utilities.

**Scan `src/commands/` to verify proposed commands follow existing patterns:**

- All commands extend `CommandBase`, use `ModeGuard` for mode enforcement, and `OutputFormatter` for output.
- Commands are registered in `src/bin/thonnas.ts` with dynamic imports.
- Deprecated commands (`module/create.ts`, `component/create.ts`) are not modified — new code must not import from them.

### Checks

- [ ] **No parallel discovery design**: Architecture doesn't propose new discovery utilities when `discovery.ts` already provides the needed primitives
- [ ] **No parallel package generation**: Architecture doesn't propose new generator classes when existing generators can be extended
- [ ] **No parallel validation**: Architecture doesn't propose standalone validation when `PackageValidator` supports rule registration
- [ ] **No parallel AI resolution**: Architecture doesn't propose custom provider loading when `ai-provider-host/runtime-loader.ts` and `HostPatchMerger` already cover patch merge
- [ ] **Host contract respected**: Designs use `AiProviderRuntime` from installed libs, not inlined provider classes or deleted `ai-providers/*` factories
- [ ] **Extends existing classes**: New functionality is designed as methods on existing classes or as composable functions in existing files, not as new parallel files
- [ ] **No imports from deprecated commands**: Shared interfaces come from `src/lib/` files, not from commands pending DEP-1 removal

**Flag as CRITICAL if:**
- Design proposes a new discovery utility when `discovery.ts` already covers the need
- Design proposes a new package generator class instead of extending existing ones
- Design proposes custom AI provider resolution outside `ai-provider-host` (e.g. new factory/resolver duplicating `runtime-loader` / `HostPatchMerger`)

**Flag as IMPORTANT if:**
- Design creates a new `src/lib/` file when an existing file could be extended
- Design doesn't explicitly state which existing utilities it composes

---

## Library Layering (CRITICAL)

The CLI codebase has an implicit layering in `src/lib/`. Designs must respect these layers.

### Layer Structure

| Layer | Files | Purpose |
|-------|-------|---------|
| **Types & Config** | `types.ts`, `config.ts`, `config-manager.ts`, `environment.ts` | Shared types, configuration, environment detection |
| **Discovery** | `discovery.ts`, `package-parser.ts` | Finding and parsing components/modules |
| **Validation** | `package-validator.ts`, `git-validator.ts` | Pre-operation validation |
| **AI Infrastructure** | `ai-provider-host/*`, `sandboxed-writer.ts` | Lib runtime load, merge/validate, init bootstrap, sandbox staging |
| **AI Operations** | `module-remover.ts`, `ai-module-wiring-extractor.ts` | AI-powered domain operations |
| **Package Generation** | `package-generator.ts`, `module-package-generator.ts` | Artifact creation |
| **Package Application** | `patch-applier.ts`, `patch-loader.ts`, `package-installer.ts` | Consuming packages |
| **Command Infrastructure** | `command-base.ts`, `mode-guard.ts`, `output-formatter.ts`, `logger.ts` | Shared command patterns |

### Checks

- [ ] **No upward dependencies**: Lower layers don't import from higher layers (e.g., discovery doesn't import from package generation)
- [ ] **AI operations decoupled from generators**: AI operations (module removal, wiring extraction) are invoked by commands, not embedded in generators
- [ ] **Commands orchestrate, libs execute**: Commands in `src/commands/` orchestrate the pipeline; `src/lib/` classes perform discrete operations
- [ ] **No command-to-command imports**: Commands don't import from other commands — shared code lives in `src/lib/`

**Flag as CRITICAL if:**
- Design embeds AI operations inside generator classes (coupling)
- Design proposes command-to-command imports
- Design introduces circular dependencies between lib files

**Flag as IMPORTANT if:**
- Layer boundaries are unclear in the design
- Commands do more than orchestration (embedding business logic)

---

## Command Architecture (IMPORTANT)

### Checks

- [ ] **CommandBase extension**: New commands extend `CommandBase`
- [ ] **Mode enforcement**: Workspace-only commands enforce via `ModeGuard.requireWorkspaceMode()`
- [ ] **Standard flag set**: Commands support `--yes`, `--json`, `--quiet`, `--help`, and relevant domain flags (`--ai-provider`, etc.)
- [ ] **Exit code contract**: Exit 0 on success, non-zero on failure
- [ ] **Output contract**: Text mode and JSON mode via `OutputFormatter`
- [ ] **Progress indicators**: Long-running operations (AI, network) show progress
- [ ] **Graceful AI degradation**: AI unavailability produces warning, not failure
- [ ] **Dynamic registration**: Commands registered in `thonnas.ts` with dynamic imports

**Flag as IMPORTANT if:**
- New commands don't follow established patterns from Phase 1-4
- Missing graceful degradation for AI operations

---

## Interface Design (IMPORTANT)

### Checks

- [ ] **Shared interfaces in `src/lib/`**: New interfaces that will be used across commands or lib files are defined in `src/lib/` (e.g., `types.ts`, `discovery.ts`), not in command files
- [ ] **Backward-compatible refactoring**: When changing existing interfaces, backward compatibility is preserved until the deprecated path is removed in DEP-1
- [ ] **Converter functions planned**: When replacing one interface with another, the design includes converter/adapter functions
- [ ] **DiscoveredModule vs ComponentModuleInfo**: Designs using module information specify whether they use `DiscoveredModule` (from `discovery.ts`) or `ComponentModuleInfo` (deprecated, from `module/create.ts`), and include mapping if both are needed

**Flag as IMPORTANT if:**
- Interfaces defined in command files instead of lib files
- No backward compatibility plan for interface changes

---

## Findings Format

Report each finding as:

```markdown
### F-{number}: {Title}

**Severity:** CRITICAL | IMPORTANT | NICE-TO-HAVE
**Section:** {which design doc section}
**Description:** {what's wrong or missing}
**Recommendation:** {specific action to fix it}
```

