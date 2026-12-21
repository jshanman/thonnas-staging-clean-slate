import { spawn } from 'node:child_process';
import { KeychainError } from './types';

// @intent Run an OS keychain tool without a shell, with a hard timeout so a locked-keychain prompt never hangs a run (AC-6.8)

export interface ToolRunOptions {
  /** Written to stdin then closed. Never copied into errors. */
  input?: string;
  /** Extra environment for the child only (merged over process.env). Never copied into errors. */
  env?: Record<string, string>;
  timeoutMs?: number;
}

export interface ToolResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

export type ToolRunner = (command: string, args: string[], options?: ToolRunOptions) => Promise<ToolResult>;

const MAX_CAPTURE = 1024 * 1024;
export const DEFAULT_TOOL_TIMEOUT_MS = 15_000;

export const runKeychainTool: ToolRunner = (command, args, options = {}) =>
  new Promise<ToolResult>((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...(options.env ?? {}) },
        windowsHide: true,
        shell: false,
      });
    } catch {
      reject(new KeychainError('unavailable', `Could not start ${command}.`));
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
      reject(
        new KeychainError(
          'timeout',
          `${command} did not answer within ${Math.round(timeoutMs / 1000)}s.`,
          `${command} did not answer in time; the keychain may be locked or waiting for an approval prompt. Unlock it (or approve the prompt) and run the command again.`,
        ),
      );
    }, timeoutMs);
    child.stdout.on('data', (b: Buffer) => {
      if (stdout.length < MAX_CAPTURE) stdout += b.toString('utf8');
    });
    child.stderr.on('data', (b: Buffer) => {
      if (stderr.length < MAX_CAPTURE) stderr += b.toString('utf8');
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        err.code === 'ENOENT'
          ? new KeychainError('unavailable', `${command} is not installed or not on PATH.`)
          : new KeychainError('failed', `Could not run ${command} (${err.code ?? 'error'}).`),
      );
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, code });
    });
    child.stdin.on('error', () => {
      /* tool exited before reading stdin */
    });
    child.stdin.end(options.input ?? '');
  });

