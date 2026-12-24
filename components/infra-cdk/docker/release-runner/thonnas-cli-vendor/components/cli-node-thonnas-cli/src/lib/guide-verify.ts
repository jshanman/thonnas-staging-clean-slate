import fs from 'node:fs/promises';
import path from 'node:path';

// @intent Shared guide/verify helpers for config and secrets metadata (pure; no src/config imports)

/** Script extensions run by node; every other supported extension runs through bash. */
export const NODE_SCRIPT_EXTENSIONS = ['.js', '.cjs', '.mjs'] as const;
export const SUPPORTED_SCRIPT_EXTENSIONS = [...NODE_SCRIPT_EXTENSIONS, '.sh'] as const;

// @intent Build the shell command that runs a package script (node for .js/.cjs/.mjs, else bash)
export function scriptCommand(scriptPath: string): string {
  const ext = path.extname(scriptPath).toLowerCase();
  if ((NODE_SCRIPT_EXTENSIONS as readonly string[]).includes(ext)) {
    return `node "${scriptPath}"`;
  }
  return `bash "${scriptPath}"`;
}

// @intent Same decision as scriptCommand but as argv, so no shell ever interpolates the path
export function scriptInvocation(scriptPath: string): { command: string; args: string[] } {
  const ext = path.extname(scriptPath).toLowerCase();
  return (NODE_SCRIPT_EXTENSIONS as readonly string[]).includes(ext)
    ? { command: 'node', args: [scriptPath] }
    : { command: 'bash', args: [scriptPath] };
}

// @intent Report whether a script path has an extension thonnas can execute
export function isSupportedScriptExtension(scriptPath: string): boolean {
  return (SUPPORTED_SCRIPT_EXTENSIONS as readonly string[]).includes(path.extname(scriptPath).toLowerCase());
}

export interface GuideVerifyEntryFields {
  name?: string;
  sourceType?: unknown;
  guide?: unknown;
  verify?: unknown;
}

export interface NormalizedVerify {
  script: string;
  timeoutSeconds: number;
}

export const DEFAULT_VERIFY_TIMEOUT_SECONDS = 30;

// @intent Turn the string-or-object verify field into one shape with the default timeout applied
export function normalizeVerify(verify: unknown): NormalizedVerify | undefined {
  if (typeof verify === 'string' && verify.trim()) {
    return { script: verify.trim(), timeoutSeconds: DEFAULT_VERIFY_TIMEOUT_SECONDS };
  }
  if (verify && typeof verify === 'object' && !Array.isArray(verify)) {
    const obj = verify as { script?: unknown; timeoutSeconds?: unknown };
    if (typeof obj.script === 'string' && obj.script.trim()) {
      // @intent A 0, negative or NaN timeout would kill the script at once; clamp to the schema range (1-600)
      const raw = typeof obj.timeoutSeconds === 'number' && Number.isFinite(obj.timeoutSeconds) ? obj.timeoutSeconds : DEFAULT_VERIFY_TIMEOUT_SECONDS;
      const t = Math.min(600, Math.max(1, raw));
      return { script: obj.script.trim(), timeoutSeconds: t };
    }
  }
  return undefined;
}

// @intent Resolve a package-relative path, refusing anything that escapes the package directory
export async function resolveInsidePackage(packageDir: string, rel: string): Promise<string | undefined> {
  if (!rel || path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || /^[\\/]/.test(rel)) return undefined;
  if (rel.split(/[\\/]+/).includes('..')) return undefined;
  const root = path.resolve(packageDir);
  const target = path.resolve(root, rel);
  const lexical = path.relative(root, target);
  if (lexical.startsWith('..') || path.isAbsolute(lexical)) return undefined;
  try {
    const realRoot = await fs.realpath(root);
    const realTarget = await fs.realpath(target);
    const real = path.relative(realRoot, realTarget);
    if (real.startsWith('..') || path.isAbsolute(real)) return undefined;
  } catch {
    // Target does not exist yet; the lexical check above is the guard and callers report the missing file.
  }
  return target;
}

// @intent Read a one-line summary from guide front-matter or its first paragraph
export async function readGuideSummary(guidePath: string): Promise<string> {
  let text: string;
  try {
    text = await fs.readFile(guidePath, 'utf-8');
  } catch {
    return '';
  }
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  let body = normalized;
  const fm = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
  if (fm) {
    body = normalized.slice(fm[0].length);
    const summary = fm[1].match(/^summary:\s*(.+)$/m);
    if (summary) return clip(summary[1].trim().replace(/^["']|["']$/g, ''));
  }
  for (const block of body.split(/\n\s*\n/)) {
    const line = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('```'))
      .join(' ');
    if (line) return clip(line);
  }
  return '';
}

function clip(text: string): string {
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

// @intent Decide whether an entry's sourceType means a person (or script) must supply the value
export function entryNeedsGuide(sourceType: unknown): boolean {
  const kind =
    typeof sourceType === 'string'
      ? sourceType
      : sourceType && typeof sourceType === 'object'
        ? (sourceType as { type?: unknown }).type
        : undefined;
  return kind === 'user-provided' || kind === 'script-or-user-provided';
}

export type GuideVerifyFindingKind =
  | 'missing-guide-file'
  | 'empty-guide'
  | 'unsafe-path'
  | 'missing-verify-file'
  | 'unsupported-verify-extension'
  | 'uncovered';

export interface GuideVerifyFinding {
  file: string;
  entry: string;
  kind: GuideVerifyFindingKind;
  message: string;
}

// @intent Check every user-provided entry's guide/verify references and coverage for one metadata file
export async function checkGuideVerify(
  metadataFile: string,
  data: { exports?: GuideVerifyEntryFields[]; internal?: GuideVerifyEntryFields[] },
): Promise<GuideVerifyFinding[]> {
  const packageDir = path.dirname(metadataFile);
  const findings: GuideVerifyFinding[] = [];
  const entries = [...(data.exports ?? []), ...(data.internal ?? [])];
  for (const entry of entries) {
    const name = entry.name ?? '(unnamed)';
    const push = (kind: GuideVerifyFindingKind, message: string) =>
      findings.push({ file: metadataFile, entry: name, kind, message });

    if (typeof entry.guide === 'string') {
      const abs = await resolveInsidePackage(packageDir, entry.guide);
      if (!abs) {
        push('unsafe-path', `guide "${entry.guide}" must be a relative path inside the package`);
      } else {
        const content = await fs.readFile(abs, 'utf-8').catch(() => undefined);
        if (content === undefined) push('missing-guide-file', `guide file not found: ${entry.guide}`);
        else if (!content.trim() || path.extname(abs).toLowerCase() !== '.md') {
          push('empty-guide', `guide must be a non-empty .md file: ${entry.guide}`);
        }
      }
    }

    const verify = normalizeVerify(entry.verify);
    if (verify) {
      const abs = await resolveInsidePackage(packageDir, verify.script);
      if (!abs) {
        push('unsafe-path', `verify script "${verify.script}" must be a relative path inside the package`);
      } else if (!isSupportedScriptExtension(abs)) {
        push('unsupported-verify-extension', `verify script must end in ${SUPPORTED_SCRIPT_EXTENSIONS.join(', ')}: ${verify.script}`);
      } else if (!(await fs.stat(abs).then((s) => s.isFile(), () => false))) {
        push('missing-verify-file', `verify script not found: ${verify.script}`);
      }
    }

    if (entryNeedsGuide(entry.sourceType)) {
      // @intent Only a guide is required; a verify script is optional (it may later raise a package's quality score).
      const hasGuide = typeof entry.guide === 'string' && entry.guide.length > 0;
      if (!hasGuide) push('uncovered', 'user-provided value has no guide');
    }
  }
  return findings;
}

