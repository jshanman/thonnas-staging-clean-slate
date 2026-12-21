/**
 * Auth token storage for marketplace authentication.
 *
 * Tokens are stored in .thonnas/.thonnasrc using npmrc-style key/value lines
 * so secrets stay out of committed project/preferences/thonnas-cli.json.
 *
 * Two locations are checked: the current project's .thonnas/.thonnasrc (project-local,
 * can override) and ~/.thonnas/.thonnasrc (user-level, shared across every project on this
 * machine). `thonnas login`/`logout` write/clear both, so one login authenticates every
 * project without a separate login per project.
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { Logger } from './logger';
import { ensureThonnasGitignoreEntries } from './thonnas-gitignore';
import { findThonnasProjectRoot } from './thonnas-project-root';

const AUTH_TOKEN_KEY = 'registry_auth_token';

// @intent Store marketplace auth tokens in a gitignored npmrc-style file
export class AuthTokenStore {
  private static readonly RC_FILE = '.thonnasrc';

  // @intent Locate the Thonnas project root for auth token state
  private static getProjectRoot(): string {
    return findThonnasProjectRoot(process.cwd());
  }

  // @intent Resolve auth token file from the Thonnas project root
  private static getAuthRcFilePath(): string {
    const projectRoot = AuthTokenStore.getProjectRoot();
    return path.join(projectRoot, '.thonnas', AuthTokenStore.RC_FILE);
  }

  // @intent User-level fallback so one `thonnas login` authenticates every project on this
  // machine, not just the one it was run from
  private static getUserAuthRcFilePath(): string {
    return path.join(os.homedir(), '.thonnas', AuthTokenStore.RC_FILE);
  }

  static getAuthRcFile(): string {
    return AuthTokenStore.getAuthRcFilePath();
  }

  static getUserAuthRcFile(): string {
    return AuthTokenStore.getUserAuthRcFilePath();
  }

  // @intent Read marketplace auth token; project-local overrides user-level
  static async getToken(): Promise<string | null> {
    const projectToken = await readTokenFrom(AuthTokenStore.getAuthRcFilePath());
    if (projectToken) {
      return projectToken;
    }

    return readTokenFrom(AuthTokenStore.getUserAuthRcFilePath());
  }

  // @intent Persist to both project-local and user-level files -- so a login from inside any
  // one project also authenticates every other project on this machine
  static async setToken(token: string): Promise<void> {
    if (!token || /[\r\n]/.test(token)) {
      throw new Error('Invalid registry auth token');
    }

    await writeTokenTo(AuthTokenStore.getAuthRcFilePath(), token);
    await ensureThonnasGitignoreEntries(AuthTokenStore.getProjectRoot(), ['.thonnas/.thonnasrc']);

    await writeTokenTo(AuthTokenStore.getUserAuthRcFilePath(), token);
  }

  // @intent Clear both locations -- otherwise `thonnas logout` would leave the user-level
  // token still authenticating every project
  static async clearToken(): Promise<void> {
    await clearTokenFrom(AuthTokenStore.getAuthRcFilePath());
    await clearTokenFrom(AuthTokenStore.getUserAuthRcFilePath());
  }
}

async function readTokenFrom(authRcFile: string): Promise<string | null> {
  if (!(await fs.pathExists(authRcFile))) {
    return null;
  }

  const content = await fs.readFile(authRcFile, 'utf-8');
  return parseRcValue(content, AUTH_TOKEN_KEY) ?? null;
}

async function writeTokenTo(authRcFile: string, token: string): Promise<void> {
  const existingContent = (await fs.pathExists(authRcFile))
    ? await fs.readFile(authRcFile, 'utf-8')
    : '';
  const nextLines = upsertRcValue(splitRcLines(existingContent), AUTH_TOKEN_KEY, token);

  await fs.ensureDir(path.dirname(authRcFile));
  await fs.writeFile(authRcFile, serializeRcLines(nextLines), 'utf-8');

  try {
    await fs.chmod(authRcFile, 0o600);
    Logger.debug('Set restrictive permissions (600) on auth token file');
  } catch (chmodError) {
    Logger.debug(`Could not set auth token file permissions: ${(chmodError as Error).message}`);
  }
}

async function clearTokenFrom(authRcFile: string): Promise<void> {
  if (!(await fs.pathExists(authRcFile))) {
    return;
  }

  const content = await fs.readFile(authRcFile, 'utf-8');
  const nextLines = removeRcValue(splitRcLines(content), AUTH_TOKEN_KEY);

  if (nextLines.length === 0) {
    await fs.remove(authRcFile);
    return;
  }

  await fs.writeFile(authRcFile, serializeRcLines(nextLines), 'utf-8');
}

// @intent Split rc content while preserving meaningful empty/comment lines
function splitRcLines(content: string): string[] {
  const lines = content.split(/\r?\n/);
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function serializeRcLines(lines: string[]): string {
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

// @intent Parse npmrc-style key/value pairs while ignoring comments
function parseRcValue(content: string, key: string): string | undefined {
  for (const line of splitRcLines(content)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) {
      continue;
    }

    const separatorIndex = line.indexOf('=');
    if (separatorIndex === -1) {
      continue;
    }

    const parsedKey = line.slice(0, separatorIndex).trim();
    if (parsedKey === key) {
      return stripRcQuotes(line.slice(separatorIndex + 1).trim());
    }
  }

  return undefined;
}

function stripRcQuotes(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1);
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1);
  }
  return value;
}

// @intent Match active rc keys without treating commented lines as settings
function isRcKeyLine(line: string, key: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) {
    return false;
  }

  const separatorIndex = line.indexOf('=');
  return separatorIndex !== -1 && line.slice(0, separatorIndex).trim() === key;
}

// @intent Upsert a single auth token line and collapse duplicate legacy entries
function upsertRcValue(lines: string[], key: string, value: string): string[] {
  const nextLines: string[] = [];
  let didWrite = false;

  for (const line of lines) {
    if (!isRcKeyLine(line, key)) {
      nextLines.push(line);
      continue;
    }

    if (!didWrite) {
      nextLines.push(`${key}=${value}`);
      didWrite = true;
    }
  }

  if (!didWrite) {
    nextLines.push(`${key}=${value}`);
  }

  return nextLines;
}

function removeRcValue(lines: string[], key: string): string[] {
  return lines.filter((line) => !isRcKeyLine(line, key));
}

