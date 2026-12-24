import { execFile } from 'child_process';
import * as fs from 'fs-extra';
import { Logger } from '../logger';
import { HookStatus } from './types';

let warnedHookFailure = false;

export const DEFAULT_HOOK_TIMEOUT_MS = 10_000;
const MAX_HOOK_OUTPUT_BYTES = 1024 * 1024;

export interface StatusHookArgs {
  instance: string;
  root: string;
  timeoutMs?: number;
}

/**
 * Run a component's optional status hook: `bash <script> --instance <name> --root <path>`.
 * Exit 0 = free (nothing running under that name), 1 = running for this root, 2 = occupied by another root.
 * Anything else (timeout, crash, missing script) counts as "free" so a broken hook never blocks a start.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Ask a component whether an instance name is already in use, without ever blocking on a bad hook
export async function runStatusHook(scriptPath: string, args: StatusHookArgs): Promise<HookStatus> {
  if (!(await fs.pathExists(scriptPath))) return 'free';
  return new Promise<HookStatus>((resolve) => {
    // Argument array, never a shell string: roots may contain spaces
    execFile(
      'bash',
      [scriptPath, '--instance', args.instance, '--root', args.root],
      { timeout: args.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS, windowsHide: true },
      (error, _stdout, stderr) => {
        if (!error) return resolve('free');
        // execFile reports a non-zero exit as a numeric `code`; spawn failures and timeouts use strings
        const code = (error as unknown as { code?: number | string }).code;
        if (code === 1) return resolve('mine');
        if (code === 2) return resolve('occupied');
        const reason = String(code ?? error.message);
        Logger.debug(`Status hook ${scriptPath} failed (${reason}); treating as free. ${String(stderr ?? '').trim()}`);
        if (!warnedHookFailure) {
          warnedHookFailure = true;
          Logger.warn(
            `Could not run the instance status hook (${reason}). Assuming no stack from another checkout holds the ` +
              `project name; make sure "bash" on PATH is a working bash (Git Bash or WSL) with docker available.`,
          );
        }
        return resolve('free');
      },
    );
  });
}

// @intent One integer per line is a held host port; anything else in the output is ignored
function parseHeldPorts(output: string): number[] {
  const ports = new Set<number>();
  for (const line of output.split(/\r?\n/)) {
    const text = line.trim();
    if (!/^\d{1,5}$/.test(text)) continue;
    const port = parseInt(text, 10);
    if (port >= 1 && port <= 65535) ports.add(port);
  }
  return [...ports].sort((a, b) => a - b);
}

/**
 * Ask a component's status hook which host ports its running stack holds:
 * `bash <script> --instance <name> --root <path> --ports` prints one port per line (nothing when none run, or when
 * another root holds the name). Returns null when the hook is missing, does not understand `--ports`, fails or
 * times out, so the caller falls back to what it did before the flag existed.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Learn which ports a running stack really holds, instead of assuming its defaults
export async function runStatusHookPorts(scriptPath: string, args: StatusHookArgs): Promise<number[] | null> {
  if (!(await fs.pathExists(scriptPath))) return null;
  return new Promise<number[] | null>((resolve) => {
    execFile(
      'bash',
      [scriptPath, '--instance', args.instance, '--root', args.root, '--ports'],
      { timeout: args.timeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS, windowsHide: true, maxBuffer: MAX_HOOK_OUTPUT_BYTES },
      (error, stdout) => {
        if (error) {
          // Exit 1 and 2 are the normal "running for this root" / "held by another root" answers
          const code = (error as unknown as { code?: number | string }).code;
          if (code !== 1 && code !== 2) {
            Logger.debug(`Status hook ${scriptPath} could not report ports (${String(code ?? error.message)})`);
            return resolve(null);
          }
        }
        resolve(parseHeldPorts(String(stdout ?? '')));
      },
    );
  });
}

