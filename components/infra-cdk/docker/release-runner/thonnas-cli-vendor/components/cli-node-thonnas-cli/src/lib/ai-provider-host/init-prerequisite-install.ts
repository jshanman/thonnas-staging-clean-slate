/**
 * Host AI Provider — prerequisite auto-install (Phase 2)
 *
 * Runs platform install scripts declared on the provider lib manifest.
 * Provider-agnostic: scripts live in thonnas-package.json, not the CLI.
 */

import { spawn, spawnSync, type ChildProcess } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import type {
  AiProviderPrerequisiteInstallSpec,
  AiProviderPrerequisiteSpec,
} from './manifest-types';

export type InstallPlatform = 'darwin' | 'linux' | 'win32';

export interface RunPrerequisiteInstallOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
  /** Test seam for subprocess spawn. */
  spawn?: typeof spawnInstallProcess;
}

// @intent Map Node platform to manifest install map keys
export function normalizeInstallPlatform(
  platform: NodeJS.Platform = process.platform,
): InstallPlatform | undefined {
  if (platform === 'darwin') return 'darwin';
  if (platform === 'win32') return 'win32';
  if (platform === 'linux') return 'linux';
  return undefined;
}

// @intent Resolve install script for the current or given platform
export function resolveInstallSpec(
  prerequisite: AiProviderPrerequisiteSpec | undefined,
  platform: NodeJS.Platform = process.platform,
): AiProviderPrerequisiteInstallSpec | undefined {
  if (!prerequisite?.install) return undefined;
  const key = normalizeInstallPlatform(platform);
  if (!key) return undefined;
  return prerequisite.install[key];
}

// @intent Format install command for preview before subprocess execution
export function formatInstallPreview(spec: AiProviderPrerequisiteInstallSpec): string {
  return `${spec.shell}: ${spec.script}`;
}

// @intent Build spawn argv for bash or PowerShell install scripts
export function buildInstallSpawnArgs(
  spec: AiProviderPrerequisiteInstallSpec,
): { command: string; args: string[] } {
  const shell = spec.shell.toLowerCase();
  if (shell === 'powershell' || shell === 'pwsh') {
    const command = shell === 'pwsh' ? 'pwsh' : 'powershell';
    return {
      command,
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', spec.script],
    };
  }
  if (shell === 'bash' || shell === 'sh') {
    return { command: shell, args: ['-c', spec.script] };
  }
  return { command: spec.shell, args: ['-c', spec.script] };
}

// @intent Spawn vendor install subprocess and resolve with exit code
export function spawnInstallProcess(
  spec: AiProviderPrerequisiteInstallSpec,
  options: RunPrerequisiteInstallOptions = {},
): Promise<number> {
  const { command, args } = buildInstallSpawnArgs(spec);
  const log = options.log ?? (() => undefined);
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();

  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(command, args, {
        cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
      });
    } catch (error) {
      reject(error);
      return;
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        if (line.trim()) log(line);
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        if (line.trim()) log(line);
      }
    });
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });
}

// @intent Run manifest install script and return subprocess exit code
export async function runPrerequisiteInstall(
  spec: AiProviderPrerequisiteInstallSpec,
  options: RunPrerequisiteInstallOptions = {},
): Promise<number> {
  const spawnFn = options.spawn ?? spawnInstallProcess;
  return spawnFn(spec, options);
}

export interface ProbePathCommandOptions {
  env?: NodeJS.ProcessEnv;
  homedir?: string;
  platform?: NodeJS.Platform;
  /** Test seam: return true when command exists at a path. */
  pathExists?: (filePath: string) => boolean;
  /** Test seam: PATH lookup via which/where. */
  lookupOnPath?: (command: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform) => boolean;
}

// @intent Check whether a CLI is on PATH via which/where
function defaultLookupOnPath(
  command: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): boolean {
  const isWin = platform === 'win32';
  const result = spawnSync(isWin ? 'where' : 'which', [command], {
    env,
    stdio: 'ignore',
    shell: isWin,
  });
  return result.status === 0;
}

// @intent Known user-local install dirs when PATH has not refreshed yet
export function knownLocalBinDirs(homedir: string, platform: NodeJS.Platform): string[] {
  const dirs = [path.join(homedir, '.local', 'bin')];
  if (platform === 'win32') {
    dirs.push(path.join(homedir, 'AppData', 'Local', 'Programs'));
  } else {
    dirs.push(path.join(homedir, 'bin'));
  }
  return dirs;
}

export interface PrependKnownLocalBinsOptions {
  homedir?: string;
  platform?: NodeJS.Platform;
}

// @intent Resolve PATH vs Path key so Windows env maps stay consistent
function pathEnvKey(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): 'PATH' | 'Path' {
  if (platform === 'win32' && env.Path !== undefined && env.PATH === undefined) {
    return 'Path';
  }
  return 'PATH';
}

// @intent Prepend known user-local bins so same-process spawn finds fresh installs
export function prependKnownLocalBinsToPath(
  env: NodeJS.ProcessEnv = process.env,
  options: PrependKnownLocalBinsOptions = {},
): NodeJS.ProcessEnv {
  const platform = options.platform ?? process.platform;
  const homedir = options.homedir ?? os.homedir();
  const key = pathEnvKey(env, platform);
  const sep = platform === 'win32' ? ';' : ':';
  const existing = env[key] ?? env.PATH ?? env.Path ?? '';
  const existingParts = existing.split(sep).filter(Boolean);
  const toPrepend = knownLocalBinDirs(homedir, platform).filter(
    (dir) => !existingParts.includes(dir),
  );
  if (toPrepend.length === 0) {
    return env;
  }
  const nextPath = [...toPrepend, ...existingParts].join(sep);
  env.PATH = nextPath;
  if (platform === 'win32') {
    env.Path = nextPath;
  }
  return env;
}

// @intent Clear guidance when installer OK but shell PATH still missing the CLI
export function formatPostInstallPathRefreshMessage(
  commandName: string,
  providerKey: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const localBinHint =
    platform === 'win32'
      ? '%USERPROFILE%\\.local\\bin (or the installer bin directory)'
      : '~/.local/bin';
  return [
    `Installer succeeded, but "${commandName}" is not available on PATH in this shell yet.`,
    '',
    `Add ${localBinHint} to your PATH, open a new terminal, then finish AI setup:`,
    `  thonnas ai init --ai-provider-lib ${providerKey}`,
  ].join('\n');
}

// @intent Probe PATH and known user-local bins for a vendor CLI
export function probePathCommand(
  command: string,
  options: ProbePathCommandOptions = {},
): boolean {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const homedir = options.homedir ?? os.homedir();
  const pathExists = options.pathExists ?? ((p: string) => fs.pathExistsSync(p));
  const lookupOnPath = options.lookupOnPath ?? defaultLookupOnPath;

  if (lookupOnPath(command, env, platform)) {
    return true;
  }

  const names =
    platform === 'win32'
      ? [command, `${command}.cmd`, `${command}.exe`]
      : [command];

  for (const dir of knownLocalBinDirs(homedir, platform)) {
    for (const name of names) {
      if (pathExists(path.join(dir, name))) {
        return true;
      }
    }
  }

  return false;
}

export type HttpFetchFn = (
  url: string,
  init?: { method?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean }>;

export interface ProbeHttpServiceOptions {
  /** Probe path appended to base URL (default: /api/tags). */
  path?: string;
  timeoutMs?: number;
  /** Test seam for HTTP probe. */
  fetch?: HttpFetchFn;
}

// @intent Probe HTTP daemon reachability with timeout (Ollama-style GET /api/tags)
export async function probeHttpService(
  baseUrl: string,
  options: ProbeHttpServiceOptions = {},
): Promise<boolean> {
  const fetchFn =
    options.fetch ??
    (typeof globalThis.fetch === 'function'
      ? (async (url: string, init?: { method?: string; signal?: AbortSignal }) => {
          const res = await globalThis.fetch(url, init);
          return { ok: res.ok };
        })
      : undefined);
  if (!fetchFn) return false;

  const path = options.path ?? '/api/tags';
  const timeoutMs = options.timeoutMs ?? 5000;
  const normalized = baseUrl.replace(/\/+$/, '');
  const url = `${normalized}${path.startsWith('/') ? path : `/${path}`}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { method: 'GET', signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

