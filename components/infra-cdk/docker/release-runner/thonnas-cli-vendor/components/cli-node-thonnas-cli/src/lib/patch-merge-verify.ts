/**
 * Post-AI-merge verify runner — manifest `thonnas.ai_patch_merge_verify` hook.
 */

import { spawn, type ChildProcess } from 'child_process';
import * as path from 'path';
import * as fs from 'fs-extra';
import { Logger } from './logger';
import { PackageParser } from './package-parser';
import type { UserPreferences } from './types';

export interface PatchMergeVerifyResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  command: string;
  /** True when verify was killed due to wall-clock timeout. */
  timedOut?: boolean;
}

export interface RunPatchMergeVerifyOptions extends RunPatchMergeVerifySeams {
  timeoutSecs?: number;
}

export interface RunPatchMergeVerifySeams {
  spawnCommand?: (command: string, cwd: string, timeoutSecs?: number) => Promise<PatchMergeVerifyResult>;
}

const DEFAULT_MAX_RETRIES = 5;
const DEFAULT_TIMEOUT_SECS = 120;
const VERIFY_TIMEOUT_EXIT_CODE = 124;

// @intent Substitute {file} and {glob} placeholders in verify command templates
export function substituteVerifyTemplate(
  template: string,
  mergedPaths: string[],
  projectRoot: string,
): string {
  const absPaths = mergedPaths.map((p) =>
    path.isAbsolute(p) ? p : path.join(projectRoot, p),
  );
  const file = absPaths[0] ?? '';
  const glob = absPaths.map((p) => JSON.stringify(p)).join(' ');
  return template.replace(/\{file\}/g, file).replace(/\{glob\}/g, glob);
}

// @intent Spawn verify command with optional wall-clock timeout
function spawnShellCommand(
  command: string,
  cwd: string,
  timeoutSecs?: number,
): Promise<PatchMergeVerifyResult> {
  return new Promise((resolve) => {
    const child: ChildProcess = spawn(command, [], { shell: true, cwd, env: process.env });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const finish = (result: PatchMergeVerifyResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve(result);
    };

    let timer: NodeJS.Timeout | undefined;
    let killTimer: NodeJS.Timeout | undefined;
    const effectiveTimeout =
      timeoutSecs !== undefined && !Number.isNaN(timeoutSecs) ? Math.max(1, timeoutSecs) : undefined;

    if (effectiveTimeout !== undefined) {
      timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
        killTimer = setTimeout(() => {
          if (!child.killed) {
            child.kill('SIGKILL');
          }
        }, 1000);
      }, effectiveTimeout * 1000);
    }

    child.stdout?.on('data', (d) => {
      stdout += String(d);
    });
    child.stderr?.on('data', (d) => {
      stderr += String(d);
    });
    child.on('close', (code) => {
      if (timedOut) {
        finish({
          ok: false,
          exitCode: VERIFY_TIMEOUT_EXIT_CODE,
          stdout,
          stderr: `${stderr}\nverify timed out after ${effectiveTimeout}s`.trim(),
          command,
          timedOut: true,
        });
        return;
      }
      finish({
        ok: code === 0,
        exitCode: code ?? 1,
        stdout,
        stderr,
        command,
      });
    });
    child.on('error', (err) => {
      finish({
        ok: false,
        exitCode: timedOut ? VERIFY_TIMEOUT_EXIT_CODE : 1,
        stdout,
        stderr: `${stderr}\n${err.message}`.trim(),
        command,
        timedOut,
      });
    });
  });
}

// @intent Run the manifest verify command against merged file path(s)
export async function runPatchMergeVerify(
  commandTemplate: string,
  mergedPaths: string[],
  projectRoot: string,
  options: RunPatchMergeVerifyOptions = {},
): Promise<PatchMergeVerifyResult> {
  const spawnFn = options.spawnCommand ?? spawnShellCommand;
  const command = substituteVerifyTemplate(commandTemplate, mergedPaths, projectRoot);
  Logger.verbose(`Patch merge verify: ${command}`);
  return spawnFn(command, projectRoot, options.timeoutSecs);
}

// @intent Load ai_patch_merge_verify from any thonnas-package.json path
async function readAiPatchMergeVerifyFromManifest(manifestPath: string): Promise<string | undefined> {
  if (!(await fs.pathExists(manifestPath))) {
    return undefined;
  }
  const pkg = await PackageParser.parseThonnasPackage(manifestPath, { strict: false });
  const cmd = (pkg.thonnas as { ai_patch_merge_verify?: string }).ai_patch_merge_verify;
  return typeof cmd === 'string' && cmd.length > 0 ? cmd : undefined;
}

export type PatchMergeVerifySource = 'module' | 'component' | 'project';

export interface ResolvedPatchMergeVerify {
  command: string;
  source: PatchMergeVerifySource;
}

// @intent Resolve verify command: module → component → project root (design §5, P3)
export async function resolvePatchMergeVerifyCommand(
  projectRoot: string,
  options: { componentName: string; moduleManifestPath?: string },
): Promise<ResolvedPatchMergeVerify | undefined> {
  if (options.moduleManifestPath) {
    const moduleCmd = await readAiPatchMergeVerifyFromManifest(options.moduleManifestPath);
    if (moduleCmd) {
      return { command: moduleCmd, source: 'module' };
    }
  }
  const componentCmd = await resolveComponentPatchMergeVerify(projectRoot, options.componentName);
  if (componentCmd) {
    return { command: componentCmd, source: 'component' };
  }
  const projectCmd = await resolveProjectPatchMergeVerify(projectRoot);
  if (projectCmd) {
    return { command: projectCmd, source: 'project' };
  }
  return undefined;
}

// @intent Load ai_patch_merge_verify from root thonnas-package.json (project default)
export async function resolveProjectPatchMergeVerify(projectRoot: string): Promise<string | undefined> {
  return readAiPatchMergeVerifyFromManifest(path.join(projectRoot, 'thonnas-package.json'));
}

// @intent Load ai_patch_merge_verify from a component manifest under components/
export async function resolveComponentPatchMergeVerify(
  projectRoot: string,
  componentName: string,
): Promise<string | undefined> {
  const manifestPath = path.join(projectRoot, 'components', componentName, 'thonnas-package.json');
  return readAiPatchMergeVerifyFromManifest(manifestPath);
}

// @intent Resolve max verify retries: flag > env > prefs > default 5
export function resolvePatchMergeVerifyMaxRetries(options: {
  flag?: number;
  env?: NodeJS.ProcessEnv;
  prefs?: UserPreferences;
}): number {
  if (options.flag !== undefined && !Number.isNaN(options.flag)) {
    return Math.max(0, options.flag);
  }
  const envVal = options.env?.THONNAS_PATCH_MERGE_VERIFY_MAX_RETRIES;
  if (envVal !== undefined && envVal !== '') {
    const parsed = Number(envVal);
    if (!Number.isNaN(parsed)) {
      return Math.max(0, parsed);
    }
  }
  const prefVal = options.prefs?.ai?.patch_merge_verify_max_retries;
  if (prefVal !== undefined && !Number.isNaN(prefVal)) {
    return Math.max(0, prefVal);
  }
  return DEFAULT_MAX_RETRIES;
}

// @intent Resolve verify timeout seconds: flag > env > prefs > default 120
export function resolvePatchMergeVerifyTimeoutSecs(options: {
  flag?: number;
  env?: NodeJS.ProcessEnv;
  prefs?: UserPreferences;
}): number {
  if (options.flag !== undefined && !Number.isNaN(options.flag)) {
    return Math.max(1, options.flag);
  }
  const envVal = options.env?.THONNAS_PATCH_MERGE_VERIFY_TIMEOUT_SECS;
  if (envVal !== undefined && envVal !== '') {
    const parsed = Number(envVal);
    if (!Number.isNaN(parsed)) {
      return Math.max(1, parsed);
    }
  }
  const prefVal = options.prefs?.ai?.patch_merge_verify_timeout_secs;
  if (prefVal !== undefined && !Number.isNaN(prefVal)) {
    return Math.max(1, prefVal);
  }
  return DEFAULT_TIMEOUT_SECS;
}

// @intent Build verify-failure section appended to merge intent on retry
export function formatVerifyFailureForMergePrompt(
  result: PatchMergeVerifyResult,
  attempt: number,
  maxAttempts: number,
): string {
  return [
    `## Verify failure (attempt ${attempt}/${maxAttempts})`,
    '',
    `Command: ${result.command}`,
    `Exit code: ${result.exitCode}`,
    result.timedOut ? 'Timed out: yes' : '',
    '',
    'stdout:',
    result.stdout || '(empty)',
    '',
    'stderr:',
    result.stderr || '(empty)',
    '',
    'Fix the merged file so verify passes. Output the full corrected file.',
  ]
    .filter(Boolean)
    .join('\n');
}

// @intent Write merged content to a temp path for verify without touching the target
export async function writeVerifyStagingFile(
  projectRoot: string,
  relativePath: string,
  content: string,
): Promise<string> {
  const stagingPath = path.join(projectRoot, '.thonnas', 'tmp', 'patch-merge-verify', relativePath);
  await fs.ensureDir(path.dirname(stagingPath));
  await fs.writeFile(stagingPath, content, 'utf-8');
  return stagingPath;
}

export { DEFAULT_TIMEOUT_SECS, VERIFY_TIMEOUT_EXIT_CODE };

