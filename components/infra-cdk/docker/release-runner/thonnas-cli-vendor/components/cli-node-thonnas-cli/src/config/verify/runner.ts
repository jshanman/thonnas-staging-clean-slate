import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { resolveInsidePackage, scriptInvocation } from '../../lib/guide-verify';
import { hashScript } from './trust';
import { redactValues } from './redact';

// @intent Run a package-owned verify script with values in the child environment only (never argv)

export type VerifyOutcome = 'pass' | 'fail' | 'unverified';

export interface VerifyRequest {
  /** Directory of the package or module that declares the script. */
  packageDir: string;
  /** Script path relative to packageDir. */
  script: string;
  /** Entry name reported to the script as THONNAS_VERIFY_NAME. */
  name: string;
  env: string;
  projectRoot: string;
  /** Resolved values of every user-provided entry of the package, keyed by their own names. */
  values: Record<string, string>;
  /** Subset of values that are secrets; these are redacted from the returned message. */
  secretValues: readonly string[];
  timeoutSeconds: number;
  /** Overrides timeoutSeconds (tests, THONNAS_VERIFY_TIMEOUT_MS). */
  timeoutMs?: number;
  /** sha256 the user trusted; the script is re-hashed right before it starts and refused if it changed. */
  expectedHash?: string;
  /** Test hook: where interrupt signals come from (default: the current process). */
  signalSource?: Pick<NodeJS.Process, 'on' | 'off'>;
}

export interface VerifyRunResult {
  status: VerifyOutcome;
  exitCode: number | null;
  message: string;
  durationMs: number;
}

const MAX_CAPTURE = 64 * 1024;
const MAX_MESSAGE = 200;

// @intent Effective timeout: explicit option, then THONNAS_VERIFY_TIMEOUT_MS, then the declared seconds
export function effectiveTimeoutMs(request: Pick<VerifyRequest, 'timeoutMs' | 'timeoutSeconds'>): number {
  if (typeof request.timeoutMs === 'number' && request.timeoutMs > 0) return request.timeoutMs;
  const fromEnv = Number(process.env.THONNAS_VERIFY_TIMEOUT_MS);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return request.timeoutSeconds * 1000;
}

function firstLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? ''
  );
}

function clip(text: string): string {
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE - 3)}...` : text;
}

// @intent Kill the shell and everything it started (shell:true leaves grandchildren otherwise)
function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

// @intent Exit 0 pass, 1 fail, 2 / timeout / spawn error / anything else unverified (contract in conventions docs)
export async function runVerifyScript(request: VerifyRequest): Promise<VerifyRunResult> {
  const started = Date.now();
  const redact = (text: string) => clip(redactValues(text, request.secretValues));
  const finish = (status: VerifyOutcome, exitCode: number | null, message: string): VerifyRunResult => ({
    status,
    exitCode,
    message: redact(message),
    durationMs: Date.now() - started,
  });

  const scriptPath = await resolveInsidePackage(request.packageDir, request.script);
  // @intent resolveInsidePackage tolerates a missing target; running it would surface as a false "invalid" (exit 1)
  const isFile = scriptPath ? await fs.stat(scriptPath).then((st) => st.isFile(), () => false) : false;
  if (!scriptPath || !isFile) {
    return finish('unverified', null, `Verify script "${request.script}" not found inside its package; not run`);
  }

  // @intent Close the gap between trusting a script and running it: refuse content that changed since
  if (request.expectedHash && (await hashScript(scriptPath)) !== request.expectedHash) {
    return finish('unverified', null, `Verify script "${request.script}" changed since it was trusted; not run`);
  }

  const timeoutMs = effectiveTimeoutMs(request);
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...request.values,
    THONNAS_VERIFY_NAME: request.name,
    THONNAS_ENV: request.env,
    THONNAS_PROJECT_ROOT: request.projectRoot,
  };

  return new Promise<VerifyRunResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    const invocation = scriptInvocation(scriptPath);
    const child = spawn(invocation.command, invocation.args, {
      shell: false,
      cwd: request.packageDir,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    // @intent P7: Ctrl-C (or a terminate signal) stops the running script and its children instead of leaving them behind
    const signals = request.signalSource ?? process;
    const onSignal = (signal: string) => () => {
      killTree(child.pid);
      done(finish('unverified', null, `Verify interrupted (${signal})`));
      // @intent Review fix: our listener replaced Node's default exit-on-signal; re-raise it so Ctrl-C still stops the whole command
      if (!request.signalSource) setImmediate(() => process.kill(process.pid, signal as NodeJS.Signals));
    };
    const onInt = onSignal('SIGINT');
    const onTerm = onSignal('SIGTERM');
    signals.on('SIGINT', onInt);
    signals.on('SIGTERM', onTerm);
    const done = (result: VerifyRunResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signals.off('SIGINT', onInt);
      signals.off('SIGTERM', onTerm);
      resolve(result);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
      done(finish('unverified', null, `Verify script timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_CAPTURE) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_CAPTURE) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      done(finish('unverified', null, `Could not start verify script: ${err.message}`));
    });
    const conclude = (code: number | null) => {
      if (timedOut) return;
      const message = firstLine(stdout) || firstLine(stderr);
      if (code === 0) return done(finish('pass', 0, message || 'ok'));
      if (code === 1) return done(finish('fail', 1, message || 'verify reported the value is invalid'));
      done(finish('unverified', code, message || `verify exited with code ${code ?? 'unknown'}`));
    };
    child.on('close', conclude);
    // @intent A backgrounded grandchild can hold the pipes open forever; trust the exit code after a short grace for output
    child.on('exit', (code) => {
      setTimeout(() => conclude(code), 300).unref();
    });
  });
}

