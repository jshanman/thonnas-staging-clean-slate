/**
 * Inline (deferred) wiring extraction for `thonnas module extract` / `thonnas component extract`
 * with `--ai-provider inline`. Writes prompt files + TASKS.md under extract temp; wiring files are
 * omitted until tasks are done manually or via a future resume flow.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { ModuleReferencingFileEntry } from '../../lib/discovery';
import { buildWiringIntentAnchor } from '../../lib/wiring-intent-anchor';

/** Relative path (posix) for docs, TASKS links, and JSON fields */
export const INLINE_EXTRACT_BUNDLE_REL_POSIX = '.thonnas/tmp/module-extract-inline';

/** Relative path from extract root / module repo root to inline prompt bundle (OS-specific separators) */
export const INLINE_EXTRACT_BUNDLE_DIR = path.join('.thonnas', 'tmp', 'module-extract-inline');

/** @intent Isolate component-extract inline bundle from module-extract paths */
export const INLINE_COMPONENT_EXTRACT_BUNDLE_REL_POSIX = '.thonnas/tmp/component-extract-inline';

/** @intent OS path under extracted component root for component inline prompts */
export const INLINE_COMPONENT_EXTRACT_BUNDLE_DIR = path.join('.thonnas', 'tmp', 'component-extract-inline');

// @intent Detect inline provider so extract skips live AI and emits prompt artifacts
export function isInlineAiProviderSpec(spec: string | undefined): boolean {
  return typeof spec === 'string' && spec.trim().toLowerCase() === 'inline';
}

export interface WriteInlineWiringPromptParams {
  extractTempDir: string;
  moduleName: string;
  ref: ModuleReferencingFileEntry;
  baselineContent: string;
  baselineMissing?: boolean;
  workspaceWiringContent: string;
  keepModules?: string[];
  removeModules?: string[];
  pkgName: string;
  pkgVersion: string;
  language: string;
  promptIndex: number;
}

// @intent Append one checklist row and write a per-file prompt for host AI workflows
export async function writeInlineWiringPromptArtifact(params: WriteInlineWiringPromptParams): Promise<void> {
  const {
    extractTempDir,
    moduleName,
    ref,
    baselineContent,
    baselineMissing = false,
    workspaceWiringContent,
    keepModules = [moduleName],
    removeModules = [],
    pkgName,
    pkgVersion,
    language,
    promptIndex,
  } = params;

  const root = path.join(extractTempDir, INLINE_EXTRACT_BUNDLE_DIR);
  const promptsDir = path.join(root, 'prompts');
  await fs.ensureDir(promptsDir);

  const slug = `${String(promptIndex).padStart(2, '0')}_${ref.componentName}__${ref.relativePath
    .replace(/\\/g, '/')
    .replace(/\//g, '__')
    .replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  const promptFileName = `${slug}.md`;
  const promptPath = path.join(promptsDir, promptFileName);

  const body = buildInlinePromptMarkdown({
    moduleName,
    ref,
    baselineContent,
    baselineMissing,
    workspaceWiringContent,
    keepModules,
    removeModules,
    pkgName,
    pkgVersion,
    language,
  });
  await fs.writeFile(promptPath, body, 'utf8');

  const tasksPath = path.join(root, 'TASKS.md');
  if (!(await fs.pathExists(tasksPath))) {
    const header = `# Module extract — inline wiring tasks

**Module:** \`${moduleName}\`
**Baseline packages:** see each prompt (registry \`@thonnas/*\` versions).

Execute every unchecked item using your host AI or manual workflow. Each prompt asks for the **registry baseline plus only the target module and direct dependency wiring**. Prompts with a missing baseline ask for complete file content instead of a diff.

After all wiring outputs exist, place results where your workflow expects (future: \`thonnas module extract --inline-resume\`) or re-run extract with \`--ai-provider\` set to a live provider.

---

`;
    await fs.writeFile(tasksPath, header, 'utf8');
  }

  const relPrompt = path.posix.join('prompts', promptFileName);
  const taskLine =
    `- [ ] **${ref.componentName}** \`${ref.relativePath.replace(/\\/g, '/')}\` — follow [${relPrompt}](${relPrompt})\n`;
  await fs.appendFile(tasksPath, taskLine, 'utf8');
}

function buildInlinePromptMarkdown(args: {
  moduleName: string;
  ref: ModuleReferencingFileEntry;
  baselineContent: string;
  baselineMissing: boolean;
  workspaceWiringContent: string;
  keepModules: string[];
  removeModules: string[];
  pkgName: string;
  pkgVersion: string;
  language: string;
}): string {
  const {
    moduleName,
    ref,
    baselineContent,
    baselineMissing,
    workspaceWiringContent,
    keepModules,
    removeModules,
    pkgName,
    pkgVersion,
    language,
  } = args;
  const keepList = keepModules.length ? keepModules.map((m) => `\`${m}\``).join(', ') : '(none)';
  const removeList = removeModules.length ? removeModules.map((m) => `\`${m}\``).join(', ') : '(none)';
  const rel = ref.relativePath.replace(/\\/g, '/');
  return `# Inline wiring: ${ref.componentName} / ${ref.relativePath.replace(/\\/g, '/')}

## Goal

Produce ${baselineMissing ? 'the complete target file content' : 'a **unified diff** (git format)'} so the extracted module repo contains:

1. The registry baseline for this component file.
2. Wiring for target module \`${moduleName}\` and direct dependency modules only.
3. No unrelated \`tm-*\` module references.

## Context

| Field | Value |
|-------|-------|
| Component | \`${ref.componentName}\` |
| File (relative to component) | \`${ref.relativePath.replace(/\\/g, '/')}\` |
| Registry package | \`${pkgName}@${pkgVersion}\` |
| Language | \`${language}\` |
| Target module | \`${moduleName}\` |
| Keep modules | ${keepList} |
| Remove modules / discovered unrelated modules | ${removeList} |
| Registry baseline missing | \`${baselineMissing ? 'yes' : 'no'}\` |

## Registry baseline (\`fetchComponentFileAtVersion\`)

\`\`\`${language}
${baselineContent}
\`\`\`

## Current workspace wiring (reference only; may include other edits)

\`\`\`${language}
${workspaceWiringContent}
\`\`\`

## Filtering Rules

- Keep these modules exactly: ${keepList}
- Remove these modules exactly: ${removeList}
- Never remove target module \`${moduleName}\` or direct dependency modules in the keep list.
- Preserve non-\`tm-*\` code.
- Do not copy the whole workspace file. Use it only to derive the minimal keep-module wiring.
- References like \`tm-user-count\` or \`@thonnas/tm-user-count\` are unrelated to \`tm-user\` unless explicitly listed in keep modules.

## Wiring \`@intent\` anchors (REQUIRED)

Immediately above **each** wiring insertion for \`${moduleName}\` (import line and each
registration entry), add a minimal single-line anchor using the file's comment syntax:

\`\`\`
${buildWiringIntentAnchor(moduleName, 'wire ' + moduleName, language)}
\`\`\`

These anchors let \`thonnas module install\` merge this module's wiring by anchor lookup,
order-independently, when multiple modules patch the same file. If an anchor for
\`${moduleName}\` already exists above an entry, keep it (do not duplicate).

## Required output

${baselineMissing
  ? `Return **only** the complete file content for \`${rel}\` (no markdown fences, no commentary). It must be created from filtered workspace wiring only and must include no modules outside the keep list.`
  : `Return **only** a valid unified diff patch (no markdown fences, no commentary) suitable for \`git apply\` on the baseline file path \`${rel}\`. After applying, the file must equal registry baseline + only keep-module wiring.`}

`;
}

export interface WriteInlineComponentExtractPromptParams {
  extractTempDir: string;
  componentKey: string;
  /** Basenames of module dirs removed from the extract (e.g. tm-auth) */
  moduleShortNames: string[];
  ref: ModuleReferencingFileEntry;
  /** Snapshot of the wiring file in the temp extract before deferred cleanup */
  fileContent: string;
  pkgName: string;
  language: string;
  promptIndex: number;
}

// @intent Emit TASKS + prompt for component extract without calling an LLM
export async function writeInlineComponentExtractPromptArtifact(
  params: WriteInlineComponentExtractPromptParams,
): Promise<void> {
  const {
    extractTempDir,
    componentKey,
    moduleShortNames,
    ref,
    fileContent,
    pkgName,
    language,
    promptIndex,
  } = params;

  const root = path.join(extractTempDir, INLINE_COMPONENT_EXTRACT_BUNDLE_DIR);
  const promptsDir = path.join(root, 'prompts');
  await fs.ensureDir(promptsDir);

  const slug = `${String(promptIndex).padStart(2, '0')}_${ref.componentName}__${ref.relativePath
    .replace(/\\/g, '/')
    .replace(/\//g, '__')
    .replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  const promptFileName = `${slug}.md`;
  const promptPath = path.join(promptsDir, promptFileName);

  const body = buildInlineComponentExtractPromptMarkdown({
    componentKey,
    moduleShortNames,
    ref,
    fileContent,
    pkgName,
    language,
  });
  await fs.writeFile(promptPath, body, 'utf8');

  const tasksPath = path.join(root, 'TASKS.md');
  const modulesLine = moduleShortNames.map((m) => `\`${m}\``).join(', ');
  if (!(await fs.pathExists(tasksPath))) {
    const header = `# Component extract — inline wiring tasks

**Component:** \`${componentKey}\`
**Package:** \`${pkgName}\`
**Module folder names stripped from this extract:** ${modulesLine || '(none)'}

Execute every unchecked item using your host AI or manual workflow. Each prompt asks for a **unified diff** that \`git apply\` can apply to the **file snapshot** in that prompt to remove **all** references to those modules (same contract as \`thonnas component extract\` with a live AI provider).

Wiring files were **omitted** from the extracted tree until you add the patched files at the same relative paths.

After patched files are in place, the extracted component should build without those modules. Alternatively re-run \`thonnas component extract\` with \`--ai-provider\` set to a live provider.

---

`;
    await fs.writeFile(tasksPath, header, 'utf8');
  }

  const relPrompt = path.posix.join('prompts', promptFileName);
  const relDisplay = ref.relativePath.replace(/\\/g, '/');
  const taskLine = `- [ ] \`${relDisplay}\` — follow [${relPrompt}](${relPrompt})\n`;
  await fs.appendFile(tasksPath, taskLine, 'utf8');
}

function buildInlineComponentExtractPromptMarkdown(args: {
  componentKey: string;
  moduleShortNames: string[];
  ref: ModuleReferencingFileEntry;
  fileContent: string;
  pkgName: string;
  language: string;
}): string {
  const { componentKey, moduleShortNames, ref, fileContent, pkgName, language } = args;
  const modList = moduleShortNames.length ? moduleShortNames.map((m) => `\`${m}\``).join(', ') : '(none)';
  const rel = ref.relativePath.replace(/\\/g, '/');
  return `# Component extract — inline wiring: ${componentKey} / ${rel}

## Goal

Produce a **unified diff** (git format) that:

1. Applies cleanly with \`git apply\` to the **extracted file snapshot** below (path \`${rel}\` relative to component root).
2. After apply, the file must **remove all references** to these module folder names: ${modList} (imports, registrations, tokens, etc.), consistent with how \`thonnas component extract\` strips wiring when using a live AI provider.

## Context

| Field | Value |
|-------|-------|
| Component key | \`${componentKey}\` |
| Package | \`${pkgName}\` |
| File (relative to component root) | \`${rel}\` |
| Language | \`${language}\` |

## Extract snapshot (apply patch to this content)

\`\`\`${language}
${fileContent}
\`\`\`

## Required output

Return **only** a valid unified diff patch (no markdown fences, no commentary) suitable for \`git apply\` for file path \`${rel}\`.

`;
}

/** Relative path (posix) for `thonnas module build --ai-provider inline` */
export const INLINE_MODULE_BUILD_BUNDLE_REL_POSIX = '.thonnas/tmp/module-build-inline';

/** Bundle dir under module repo root */
export const INLINE_MODULE_BUILD_BUNDLE_DIR = path.join('.thonnas', 'tmp', 'module-build-inline');

/** Results dir under module-build inline bundle */
export const INLINE_MODULE_BUILD_RESULTS_DIR = path.join(INLINE_MODULE_BUILD_BUNDLE_DIR, 'results');

/** Relative path (posix) for `thonnas component build --ai-provider inline` */
export const INLINE_COMPONENT_BUILD_BUNDLE_REL_POSIX = '.thonnas/tmp/component-build-inline';

/** Bundle dir under component root */
export const INLINE_COMPONENT_BUILD_BUNDLE_DIR = path.join('.thonnas', 'tmp', 'component-build-inline');

export interface WriteInlineModuleBuildWiringPromptParams {
  projectRoot: string;
  moduleName: string;
  ref: ModuleReferencingFileEntry;
  fileContent: string;
  language: string;
  promptIndex: number;
  baselineContent?: string;
  baselineMissing?: boolean;
  pkgName?: string;
  pkgVersion?: string;
}

// @intent Derive stable module-build inline prompt/result file paths
export function getInlineModuleBuildWiringArtifactNames(
  ref: ModuleReferencingFileEntry,
  promptIndex: number,
): { slug: string; promptFileName: string; resultFileName: string } {
  const slug = `${String(promptIndex).padStart(2, '0')}_${ref.componentName}__${ref.relativePath
    .replace(/\\/g, '/')
    .replace(/\//g, '__')
    .replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  return {
    slug,
    promptFileName: `${slug}.md`,
    resultFileName: `${slug}.patch`,
  };
}

// @intent Stable suffix for committed wiring results independent of discovery order
export function getInlineModuleBuildWiringResultSuffix(ref: ModuleReferencingFileEntry): string {
  return `${ref.componentName}__${ref.relativePath
    .replace(/\\/g, '/')
    .replace(/\//g, '__')
    .replace(/[^a-zA-Z0-9_.-]/g, '_')}.patch`;
}

// @intent Read committed module-build wiring results by index or stable path suffix
export async function readInlineModuleBuildWiringResult(
  projectRoot: string,
  ref: ModuleReferencingFileEntry,
  promptIndex: number,
): Promise<string | null> {
  const resultsDir = path.join(projectRoot, INLINE_MODULE_BUILD_RESULTS_DIR);
  const { resultFileName } = getInlineModuleBuildWiringArtifactNames(ref, promptIndex);
  const exactPath = path.join(resultsDir, resultFileName);
  if (await fs.pathExists(exactPath)) {
    return readNonEmptyPatchFile(exactPath);
  }

  const suffix = getInlineModuleBuildWiringResultSuffix(ref);
  if (!(await fs.pathExists(resultsDir))) {
    return null;
  }
  let entries: string[];
  try {
    entries = await fs.readdir(resultsDir);
  } catch {
    return null;
  }
  const matched = entries.find((entry) => entry.endsWith(suffix));
  if (!matched) {
    return null;
  }
  return readNonEmptyPatchFile(path.join(resultsDir, matched));
}

async function readNonEmptyPatchFile(resultPath: string): Promise<string> {
  const content = await fs.readFile(resultPath, 'utf8');
  if (!content.trim()) {
    throw new Error(`Inline wiring result is empty: ${resultPath}`);
  }
  return content;
}

// @intent Defer module-build wiring patches: host AI produces same install patch contract as AIModuleWiringExtractor
export async function writeInlineModuleBuildWiringPromptArtifact(
  params: WriteInlineModuleBuildWiringPromptParams,
): Promise<void> {
  const {
    projectRoot,
    moduleName,
    ref,
    fileContent,
    language,
    promptIndex,
    baselineContent = '',
    baselineMissing = true,
    pkgName = `@thonnas/${ref.componentName}`,
    pkgVersion = 'latest',
  } = params;

  const root = path.join(projectRoot, INLINE_MODULE_BUILD_BUNDLE_DIR);
  const promptsDir = path.join(root, 'prompts');
  const resultsDir = path.join(root, 'results');
  await fs.ensureDir(promptsDir);
  await fs.ensureDir(resultsDir);

  const { promptFileName, resultFileName } = getInlineModuleBuildWiringArtifactNames(ref, promptIndex);
  const promptPath = path.join(promptsDir, promptFileName);

  const rel = ref.relativePath.replace(/\\/g, '/');
  const resultRel = path.posix.join('results', resultFileName);
  const body = `# Module build — inline wiring patch: ${moduleName} / ${ref.componentName} / ${rel}

## Goal

Produce ${baselineMissing ? 'the complete target file content' : 'a **unified diff** (git format)'} for the **install-time patch** on \`${rel}\`:

1. Preimage: registry baseline for \`${pkgName}@${pkgVersion}\` (published component package with initial patches applied).
2. Postimage: module repo wiring file below (target state after install).
3. Applies cleanly with \`git apply\` during \`thonnas install\` on a fresh component install.

## Context

| Field | Value |
|-------|-------|
| Module | \`${moduleName}\` |
| Component | \`${ref.componentName}\` |
| File | \`${rel}\` |
| Registry package | \`${pkgName}@${pkgVersion}\` |
| Language | \`${language}\` |
| Registry baseline missing | \`${baselineMissing ? 'yes' : 'no'}\` |

## Registry baseline (install preimage)

\`\`\`${language}
${baselineContent}
\`\`\`

## Module repo target (install postimage)

\`\`\`${language}
${fileContent}
\`\`\`

## Wiring \`@intent\` anchors (REQUIRED)

Immediately above **each** wiring insertion for \`${moduleName}\` (import line and each
registration entry), include a minimal single-line anchor using the file's comment syntax:

\`\`\`
${buildWiringIntentAnchor(moduleName, 'wire ' + moduleName, language)}
\`\`\`

These anchors let \`thonnas module install\` merge this module's wiring by anchor lookup,
order-independently, when several modules patch the same file. Do not duplicate an anchor
that already exists for \`${moduleName}\`.

## Required output

${baselineMissing
  ? `Write **only** the complete target file content to \`${resultRel}\` (no markdown fences, no commentary).`
  : `Write **only** a valid unified diff patch (no markdown fences, no commentary) to \`${resultRel}\`. It must apply with \`git apply\` to the registry baseline above and produce the module repo target.`}

Do **not** apply this patch to the module repo working tree. When all result files are present, rerun \`thonnas module build\`.

`;
  await fs.writeFile(promptPath, body, 'utf8');

  const tasksPath = path.join(root, 'TASKS.md');
  if (!(await fs.pathExists(tasksPath))) {
    const header = `# Module build — inline wiring tasks

**Module:** \`${moduleName}\`

Each prompt asks for the final **install-time unified diff** for one wiring file, same as live AI wiring extraction during \`thonnas module build\`.

Write each result to the matching file under \`results/\`. Do **not** modify tracked source files in the module repo.

After every result file exists, rerun \`thonnas module build\` without \`--ai-provider inline\` (or rerun with inline; existing results are auto-detected). The CLI will consume these result patches in temp workspaces and write final install-time patches into \`dist/\`.

---

`;
    await fs.writeFile(tasksPath, header, 'utf8');
  }

  const relPrompt = path.posix.join('prompts', promptFileName);
  const taskLine = `- [ ] **${ref.componentName}** \`${rel}\` — [${relPrompt}](${relPrompt}) → \`${resultRel}\`\n`;
  await fs.appendFile(tasksPath, taskLine, 'utf8');
}

export interface WriteInlineComponentBuildModuleRemovalParams {
  componentPath: string;
  componentKey: string;
  plan: {
    wiringFilePath: string;
    wiringRelativePath: string;
    tmModules: string[];
    packageName: string;
  };
  fileContent: string;
  language: string;
}

// @intent Defer component-build tm-module removal: host AI edits wiring file like ModuleRemover
export async function writeInlineComponentBuildModuleRemovalArtifact(
  params: WriteInlineComponentBuildModuleRemovalParams,
): Promise<void> {
  const { componentPath, componentKey, plan, fileContent, language } = params;
  const root = path.join(componentPath, INLINE_COMPONENT_BUILD_BUNDLE_DIR);
  const promptsDir = path.join(root, 'prompts');
  await fs.ensureDir(promptsDir);

  const promptFileName = `01_${plan.wiringRelativePath.replace(/\//g, '__').replace(/[^a-zA-Z0-9_.-]/g, '_')}.md`;
  const promptPath = path.join(promptsDir, promptFileName);
  const modList = plan.tmModules.map((m) => `\`${m}\``).join(', ');
  const rel = plan.wiringRelativePath;

  const body = `# Component build — inline tm-module removal: ${componentKey} / ${rel}

## Goal

Produce the **full updated wiring file** or a **unified diff** that applies to the snapshot below so that **all** references to these \`tm-\` module folders are removed: ${modList}. Non-\`tm-\` modules must stay (same rules as \`ModuleRemover\`).

## Context

| Field | Value |
|-------|-------|
| Component | \`${componentKey}\` |
| Package | \`${plan.packageName}\` |
| Wiring file | \`${rel}\` |
| Language | \`${language}\` |

## Current wiring file

\`\`\`${language}
${fileContent}
\`\`\`

## Required output

Return either (1) **only** a valid unified diff for \`git apply\`, or (2) the complete cleaned file — whichever your workflow prefers. Match the outcome of \`thonnas component build\` with a live AI provider for module removal.

After updating the wiring file on disk, re-run \`thonnas component build\` without \`inline\`.

`;
  await fs.writeFile(promptPath, body, 'utf8');

  const tasksPath = path.join(root, 'TASKS.md');
  const header = `# Component build — inline tm-module removal tasks

**Component:** \`${componentKey}\`
**Package:** \`${plan.packageName}\`
**Remove tm-modules:** ${modList}

Edit the wiring file using [prompts/${promptFileName}](prompts/${promptFileName}), then re-run \`thonnas component build\`.

---

- [ ] \`${rel}\` — [prompts/${promptFileName}](prompts/${promptFileName})

`;
  await fs.writeFile(tasksPath, header, 'utf8');
}

