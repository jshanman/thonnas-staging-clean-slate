/**
 * Inline (deferred) patch merge for `thonnas install` / `thonnas component install`
 * with `--ai-provider inline`.
 *
 * When a manifest patch cannot be applied cleanly (Tier 1/2 fail with a context
 * mismatch) and the project has no live host AI provider, inline mode emits a
 * per-file prompt + `TASKS.md` under `.thonnas/tmp/install-inline/` instead of
 * calling an LLM. The expectation is that the Thonnas CLI is being driven by an
 * active AI chat session: the CLI reports the task-file location on completion
 * and the session performs the merge by editing the target file in place
 * (the installed working-tree file IS the final artifact, so no resume re-run
 * is required — unlike `module build` which produces dist patches).
 */

import * as fs from 'fs-extra';
import * as path from 'path';

/** Relative path (posix) for docs, TASKS links, and JSON fields. */
export const INLINE_INSTALL_MERGE_BUNDLE_REL_POSIX = '.thonnas/tmp/install-inline';

/** Bundle dir under project root (OS-specific separators). */
export const INLINE_INSTALL_MERGE_BUNDLE_DIR = path.join('.thonnas', 'tmp', 'install-inline');

// @intent Detect inline provider so install defers merges to host AI prompts
export function isInlineAiProviderSpec(spec: string | undefined): boolean {
  return typeof spec === 'string' && spec.trim().toLowerCase() === 'inline';
}

/** Error-message prefix marking a patch result as inline-deferred (not a true failure). */
export const INLINE_MERGE_DEFERRED_ERROR_PREFIX = 'Deferred to inline AI merge';

// @intent Identify requires_ai results that were intentionally deferred to inline prompts
export function isInlineDeferredResult(result: { status: string; error?: string }): boolean {
  return (
    result.status === 'requires_ai' &&
    typeof result.error === 'string' &&
    result.error.startsWith(INLINE_MERGE_DEFERRED_ERROR_PREFIX)
  );
}

export interface WriteInlineMergePromptParams {
  projectRoot: string;
  /** Target file path relative to project root. */
  targetPath: string;
  /** Current on-disk content of the target file (merge preimage). */
  currentFileContent: string;
  /** Failing manifest patch (unified diff) that could not auto-apply. */
  patchContent: string;
  /** Package the patch originates from (e.g. @thonnas/tm-user). */
  packageName: string;
  /** Component the file belongs to (or project-root). */
  componentName: string;
  /** Optional high-level intent for the change. */
  intent?: string;
  /** 1-based ordinal for stable prompt file naming. */
  promptIndex: number;
}

// @intent Derive a stable prompt file name from the target path + ordinal
export function getInlineMergeArtifactNames(
  targetPath: string,
  promptIndex: number,
): { slug: string; promptFileName: string } {
  const slug = `${String(promptIndex).padStart(2, '0')}_${targetPath
    .replace(/\\/g, '/')
    .replace(/\//g, '__')
    .replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  return { slug, promptFileName: `${slug}.md` };
}

// @intent Map a file extension to a fenced-code language hint for prompts
function deriveLanguage(targetPath: string): string {
  const ext = path.extname(targetPath).replace(/^\./, '').toLowerCase();
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'tsx',
    js: 'javascript',
    jsx: 'jsx',
    go: 'go',
    py: 'python',
    rb: 'ruby',
    java: 'java',
    cs: 'csharp',
    rs: 'rust',
    json: 'json',
    yml: 'yaml',
    yaml: 'yaml',
    md: 'markdown',
    sh: 'bash',
  };
  return map[ext] ?? '';
}

/**
 * Write one inline merge prompt and append a checklist row to `TASKS.md`.
 * Returns the absolute paths so callers can report them on completion.
 */
// @intent Emit a deferred merge task the host AI session applies in place
export async function writeInlineMergePromptArtifact(
  params: WriteInlineMergePromptParams,
): Promise<{ tasksPath: string; promptPath: string }> {
  const {
    projectRoot,
    targetPath,
    currentFileContent,
    patchContent,
    packageName,
    componentName,
    intent,
    promptIndex,
  } = params;

  const root = path.join(projectRoot, INLINE_INSTALL_MERGE_BUNDLE_DIR);
  const promptsDir = path.join(root, 'prompts');
  await fs.ensureDir(promptsDir);

  const { promptFileName } = getInlineMergeArtifactNames(targetPath, promptIndex);
  const promptPath = path.join(promptsDir, promptFileName);
  const rel = targetPath.replace(/\\/g, '/');
  const language = deriveLanguage(targetPath);

  const body = `# Install — inline patch merge: ${rel}

## Goal

The installer could not apply a manifest patch cleanly (context mismatch). Merge
the failing patch into the **current file** below and write the merged result
**directly to** \`${rel}\` in the working tree. The installed file is the final
artifact — do not write to a separate results file.

## Context

| Field | Value |
|-------|-------|
| File | \`${rel}\` |
| Package | \`${packageName}\` |
| Component | \`${componentName}\` |
${intent ? `| Intent | ${intent.replace(/\n/g, ' ')} |\n` : ''}
## Failing patch (unified diff)

\`\`\`diff
${patchContent}
\`\`\`

## Current file (merge preimage)

\`\`\`${language}
${currentFileContent}
\`\`\`

## Rules

- Apply the **intent** of the patch on top of the current file; preserve local
  customizations that are unrelated to the patch.
- Keep the file valid and buildable for its language.
- Do not introduce conflict markers (\`<<<<<<<\`, \`=======\`, \`>>>>>>>\`).
- Write only the merged file content to \`${rel}\`; no commentary, no fences.

## Done

After writing the merged \`${rel}\`, mark this row complete in \`TASKS.md\`.
Re-running \`thonnas install\` is optional (it will re-validate), but the merge
itself is complete once the file is written.
`;
  await fs.writeFile(promptPath, body, 'utf8');

  const tasksPath = path.join(root, 'TASKS.md');
  if (!(await fs.pathExists(tasksPath))) {
    const header = `# Install — inline patch merge tasks

These patches could not be applied automatically and no live AI provider is
bootstrapped. The Thonnas CLI deferred them to you (the active AI session).

For each unchecked item: open the linked prompt, merge the failing patch into the
named file, and write the merged result **directly to that file** in the working
tree. When every item is done, the install patches are resolved.

---

`;
    await fs.writeFile(tasksPath, header, 'utf8');
  }

  const relPrompt = path.posix.join('prompts', promptFileName);
  const taskLine = `- [ ] \`${rel}\` (${packageName}) — follow [${relPrompt}](${relPrompt})\n`;
  await fs.appendFile(tasksPath, taskLine, 'utf8');

  return { tasksPath, promptPath };
}

