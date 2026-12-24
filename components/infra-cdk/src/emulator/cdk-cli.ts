// @intent Run the aws-cdk CLI the same way infra-provider does (npx, Windows shell mode) and capture output
import { spawn } from 'node:child_process';

export interface CdkRunResult {
  code: number;
  output: string;
}

export function runCdkCli(
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; echo?: boolean },
): Promise<CdkRunResult> {
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  return new Promise<CdkRunResult>((resolve, reject) => {
    const child = spawn(npx, ['aws-cdk', ...args], {
      cwd: options.cwd,
      env: options.env,
      // On Windows, spawn(npx.cmd) needs a shell (same reason as infra-provider's runCdkCommand).
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const onData = (chunk: Buffer) => {
      const text = chunk.toString();
      output += text;
      if (options.echo) process.stdout.write(text);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', reject);
    child.on('exit', (code) => resolve({ code: code ?? 1, output }));
  });
}

/** `aws-cdk --version`, e.g. "2.1148.1 (build fcf5e34)"; undefined when it cannot be determined. */
export async function cdkVersion(cwd: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  try {
    const result = await runCdkCli(['--version'], { cwd, env });
    const last = result.output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
    return result.code === 0 ? last : undefined;
  } catch {
    return undefined;
  }
}

/** Quote the --app value the way infra-provider does so "node <path>" stays one argument on Windows. */
export function appArgFor(entryPath: string): string {
  const forward = entryPath.replace(/\\/g, '/');
  return process.platform === 'win32' ? `"node ${forward}"` : `node ${forward}`;
}

