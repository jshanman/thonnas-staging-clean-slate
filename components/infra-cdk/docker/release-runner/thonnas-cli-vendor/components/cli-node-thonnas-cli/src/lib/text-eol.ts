import * as path from 'path';
import * as fs from 'fs-extra';

/** Unix-executed script extensions that must always use LF line endings. */
const UNIX_SCRIPT_EXTENSIONS = new Set(['.sh', '.bash', '.zsh', '.ksh', '.fish']);

/** Windows-native script extensions that should not be forced to LF. */
const WINDOWS_SCRIPT_EXTENSIONS = new Set(['.bat', '.cmd', '.ps1']);

// @intent Detect shell scripts that Linux containers execute and must stay LF.
export function requiresUnixLfLineEndings(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return UNIX_SCRIPT_EXTENSIONS.has(ext);
}

// @intent Decide whether patch/copy text output should be normalized to LF on the host.
export function shouldNormalizePatchTextToLf(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (WINDOWS_SCRIPT_EXTENSIONS.has(ext)) {
    return false;
  }
  return true;
}

// @intent Normalize any CRLF or lone CR sequences to LF for cross-platform text artifacts.
export function normalizeTextToLf(content: string): string {
  return content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

// @intent Detect CRLF so install/build tests can assert Unix-safe shell scripts on Windows hosts.
export function hasCrLfLineEndings(content: string): boolean {
  return content.includes('\r\n') || (content.includes('\r') && !content.includes('\n'));
}

// @intent Rewrite file content to LF when patch/copy output must be Unix-safe.
export async function ensureFileUsesLfIfNeeded(
  filePath: string,
  options: { force?: boolean } = {},
): Promise<boolean> {
  if (!(await fs.pathExists(filePath))) {
    return false;
  }

  const shouldNormalize = options.force ?? shouldNormalizePatchTextToLf(filePath);
  if (!shouldNormalize) {
    return false;
  }

  const content = await fs.readFile(filePath, 'utf-8');
  const normalized = normalizeTextToLf(content);
  if (normalized === content) {
    return false;
  }

  await fs.writeFile(filePath, normalized, 'utf-8');
  return true;
}

// @intent Validate packaged shell scripts before publish so LF regressions fail at build time.
export function assertUnixScriptUsesLf(filePath: string, content: string): void {
  if (!requiresUnixLfLineEndings(filePath)) {
    return;
  }
  if (hasCrLfLineEndings(content)) {
    throw new Error(`Shell script must use LF line endings: ${filePath}`);
  }
}

