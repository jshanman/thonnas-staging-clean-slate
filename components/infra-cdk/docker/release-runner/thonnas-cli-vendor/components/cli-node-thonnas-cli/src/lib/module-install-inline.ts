/**
 * Inline (deferred) wiring merge for `thonnas module install --ai-provider inline` (P10d).
 *
 * When a module wiring patch cannot be applied automatically (context mismatch →
 * `requires_ai`, or a 3-way merge left conflict markers → `conflict`) and the project
 * has no live host AI provider, inline mode emits a per-file prompt + `TASKS.md` under
 * `.thonnas/tmp/module-install-inline/` instead of calling an LLM. The CLI is expected
 * to be driven by an active AI chat session: it reports the task-file location and the
 * session performs the merge by editing the target file in place.
 *
 * The prompt is **anchor-aware**: it instructs the session to merge by locating
 * `@intent [<module>]` anchors (added by `module build`/`extract`, P10d), making
 * multi-module merges of the same file order-independent and idempotent.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import { buildWiringIntentAnchor } from './wiring-intent-anchor';

/** Relative path (posix) for docs, TASKS links, and JSON fields. */
export const INLINE_MODULE_INSTALL_BUNDLE_REL_POSIX = '.thonnas/tmp/module-install-inline';

/** Bundle dir under project root (OS-specific separators). */
export const INLINE_MODULE_INSTALL_BUNDLE_DIR = path.join('.thonnas', 'tmp', 'module-install-inline');

export interface WriteModuleInstallInlineMergeParams {
  projectRoot: string;
  /** Target wiring file path relative to project root. */
  targetPath: string;
  /** Current on-disk content (may contain conflict markers for `conflict`). */
  currentFileContent: string;
  /** Failing module wiring patch (unified diff). */
  patchContent: string;
  /** Why the patch could not auto-apply. */
  reason: 'requires_ai' | 'conflict';
  /** Target module key, e.g. tm-user. */
  moduleName: string;
  /** Component the file belongs to. */
  componentName: string;
  /** Package the module ships as, e.g. @thonnas/tm-user. */
  packageName: string;
  /** Language for the comment leader + fenced code. */
  language: string;
  /** Optional wiring strategy hint (e.g. auth.user). */
  strategy?: string;
  /** 1-based ordinal for stable prompt naming. */
  promptIndex: number;
}

// @intent Derive a stable prompt file name from the target path + ordinal
export function getModuleInstallInlineArtifactNames(
  targetPath: string,
  promptIndex: number,
): { slug: string; promptFileName: string } {
  const slug = `${String(promptIndex).padStart(2, '0')}_${targetPath
    .replace(/\\/g, '/')
    .replace(/\//g, '__')
    .replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  return { slug, promptFileName: `${slug}.md` };
}

// @intent Write one anchor-aware module-install merge prompt + append a TASKS row
export async function writeModuleInstallInlineMergeArtifact(
  params: WriteModuleInstallInlineMergeParams,
): Promise<{ tasksPath: string; promptPath: string }> {
  const {
    projectRoot,
    targetPath,
    currentFileContent,
    patchContent,
    reason,
    moduleName,
    componentName,
    packageName,
    language,
    strategy,
    promptIndex,
  } = params;

  const root = path.join(projectRoot, INLINE_MODULE_INSTALL_BUNDLE_DIR);
  const promptsDir = path.join(root, 'prompts');
  await fs.ensureDir(promptsDir);

  const { promptFileName } = getModuleInstallInlineArtifactNames(targetPath, promptIndex);
  const promptPath = path.join(promptsDir, promptFileName);
  const rel = targetPath.replace(/\\/g, '/');
  const anchorExample = buildWiringIntentAnchor(moduleName, `wire ${moduleName}`, language);

  const reasonLine =
    reason === 'conflict'
      ? 'A 3-way merge applied but left **conflict markers** (`<<<<<<<`, `=======`, `>>>>>>>`) in the file below. Resolve them, keeping the target module wiring.'
      : 'The wiring patch could not be applied automatically (context mismatch). Merge the patch intent into the file below.';

  const body = `# Module install — inline wiring merge: ${moduleName} → ${componentName} / ${rel}

## Goal

${reasonLine} Write the merged result **directly to** \`${rel}\` in the working tree.
The installed file is the final artifact — do not write to a separate results file.

## Context

| Field | Value |
|-------|-------|
| Target module | \`${moduleName}\` |
| Package | \`${packageName}\` |
| Component | \`${componentName}\` |
| Wiring file | \`${rel}\` |
| Language | \`${language}\` |
${strategy ? `| Wiring strategy | \`${strategy}\` |\n` : ''}| Reason | \`${reason}\` |

## How to merge (anchor-first, with fallback)

Thonnas wiring *may* be marked with minimal single-line anchors above each insertion, e.g.:

\`\`\`
${anchorExample}
\`\`\`

Anchors make placement unambiguous, but **they are optional** — older modules and
hand-written wiring files may have none. Work through these steps in order:

1. **Anchor in the file:** if an \`@intent [${moduleName}]\` anchor already exists, the
   module is already (partly) wired — reconcile against it and **do not duplicate** its wiring.
2. **Anchor in the patch:** if the failing patch's added lines include an
   \`@intent [${moduleName}]\` anchor, place the wiring + that anchor together.
3. **No anchor anywhere (fallback):** locate the right spot by **structure**, not line
   numbers — match the imports/registration section of this **${language}**${strategy ? ` \`${strategy}\`` : ''}
   wiring file and the module's symbols (e.g. the \`${moduleName}\` import path and its
   \`*Module\`/\`Wire*\`/registration entry shown in the patch). Insert the wiring there.
4. **Always add the anchor:** whichever path you took, ensure each inserted wiring line is
   preceded by its \`@intent [${moduleName}]\` anchor so future merges of this file are
   unambiguous. Add anchors only for **${moduleName}**; do not invent anchors for other
   modules that don't have them.
5. **Preserve everything else:** keep every other module's wiring (anchored or not) and all
   non-\`tm-*\` code. Order does not matter — other modules may be wired before or after this one.

## Failing patch (unified diff)

\`\`\`diff
${patchContent}
\`\`\`

## Current file${reason === 'conflict' ? ' (contains conflict markers)' : ''}

\`\`\`${language}
${currentFileContent}
\`\`\`

## Done

After writing the merged \`${rel}\` (no conflict markers, valid ${language}), mark this
row complete in \`TASKS.md\`. Re-running \`thonnas module install\` is optional.
`;
  await fs.writeFile(promptPath, body, 'utf8');

  const tasksPath = path.join(root, 'TASKS.md');
  if (!(await fs.pathExists(tasksPath))) {
    const header = `# Module install — inline wiring merge tasks

These module wiring patches could not be applied automatically and no live AI provider
is bootstrapped. The Thonnas CLI deferred them to you (the active AI session).

For each unchecked item: open the linked prompt and merge the module's wiring into the
named file **in place**. Prefer the \`@intent [<module>]\` anchors for order-independent
placement; if a file has none, place by structure/symbols and add the anchor as you go.
When every item is done, the module wiring is resolved.

---

`;
    await fs.writeFile(tasksPath, header, 'utf8');
  }

  const relPrompt = path.posix.join('prompts', promptFileName);
  const taskLine = `- [ ] \`${rel}\` (${moduleName} → ${componentName}) — follow [${relPrompt}](${relPrompt})\n`;
  await fs.appendFile(tasksPath, taskLine, 'utf8');

  return { tasksPath, promptPath };
}

