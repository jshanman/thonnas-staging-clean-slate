#!/usr/bin/env node
// @intent FEAT-018 phase 4: run a command (docker compose up) with the active secret manager's secrets injected into the CONTAINERS.
// Usage: with-secrets.js --env <env> --secrets-compose <file> -- <command...>
// Secrets travel only through this process's child environment (THONNAS_SECRET__<COMPONENT>__<VAR>), referenced by the values-free compose
// mapping file. Nothing is written to disk, nothing appears in argv or output. docker inspect may show them (accepted for local).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TIMEOUT_MS = 60_000;
// @intent Starting a backend (image pull, certificates) is slower than reading a secret, so it has its own budget (seconds)
const PREREQ_TIMEOUT_SEC = Math.max(10, Number(process.env.THONNAS_PREREQ_TIMEOUT_SEC) || 180);

// @intent Same slug rule as scripts/lib/secrets-compose.ts (kept in sync by test)
export function slugFor(instanceKey) {
  return instanceKey.toUpperCase().replace(/::/g, '__').replace(/[^A-Z0-9_]+/g, '_').replace(/_{3,}/g, '__').replace(/^_+|_+$/g, '');
}

/** Insert `-f <file>` after the last `-f <x>` pair so it overrides earlier files; append before `up`-style subcommands otherwise. */
export function insertComposeFile(args, file) {
  let last = -1;
  for (let i = 0; i < args.length - 1; i += 1) {
    if (args[i] === '-f' || args[i] === '--file') last = i + 1;
  }
  if (last >= 0) return [...args.slice(0, last + 1), '-f', file, ...args.slice(last + 1)];
  const sub = args.findIndex((a) => ['up', 'run', 'create', 'start', 'config'].includes(a));
  if (sub < 0) return [...args, '-f', file];
  return [...args.slice(0, sub), '-f', file, ...args.slice(sub)];
}

function parseArgs(argv) {
  const dd = argv.indexOf('--');
  const own = dd >= 0 ? argv.slice(0, dd) : argv;
  const command = dd >= 0 ? argv.slice(dd + 1) : [];
  const out = { env: 'development', secretsCompose: '', command };
  for (let i = 0; i < own.length; i += 1) {
    if (own[i] === '--env') out.env = own[++i];
    else if (own[i] === '--secrets-compose') out.secretsCompose = own[++i];
  }
  return out;
}

function projectRoot() {
  return process.env.THONNAS_PROJECT_ROOT || process.cwd();
}

// @intent Same file name the CLI writes: "/" in an env name (feature/x) becomes "_"
export function markerName(env) {
  return `secrets-injected.${String(env).replace(/[\\/]/g, '_')}`;
}

function markerExists(env) {
  return fs.existsSync(path.join(projectRoot(), 'project', 'generated', 'config', markerName(env)));
}

/** Everything before `up`, then `up -d --wait` for just the named services. No secrets are involved in this step. */
export function prerequisiteCommand(command, services, waitTimeoutSec = PREREQ_TIMEOUT_SEC) {
  const up = command.indexOf('up');
  const head = up >= 0 ? command.slice(0, up) : command;
  return [...head, 'up', '-d', '--wait', '--wait-timeout', String(waitTimeoutSec), ...services];
}

/** Run a command with fixed args to completion, mapping Windows shims the same way runCommand does. */
function runFixed(command, { timeoutMs, env = process.env, inherit = false } = {}) {
  let [file, ...args] = command;
  if (process.platform === 'win32' && !/\.(exe|com)$/i.test(file)) {
    if (fs.existsSync(`${file}.exe`)) file = `${file}.exe`;
    else {
      const gitBash = process.env.EXEPATH ? path.join(process.env.EXEPATH, 'bin', 'bash.exe') : '';
      args = ['-c', 'exec "$0" "$@"', file, ...args];
      file = gitBash && fs.existsSync(gitBash) ? gitBash : 'bash';
    }
  }
  return spawnSync(file, args, { encoding: 'utf8', timeout: timeoutMs, env, cwd: projectRoot(), stdio: inherit ? ['ignore', 'inherit', 'inherit'] : undefined, maxBuffer: 16 * 1024 * 1024 });
}

function bashFile() {
  if (process.platform !== 'win32') return 'bash';
  const gitBash = process.env.EXEPATH ? path.join(process.env.EXEPATH, 'bin', 'bash.exe') : '';
  return gitBash && fs.existsSync(gitBash) ? gitBash : 'bash';
}

// @intent Ask the CLI which backend serves this env and what must be running for it. Old CLIs without the command mean "no prerequisites".
function readBackend(env) {
  const { file, lead } = cliInvocation();
  const args = [...lead, 'config', 'backend', '--env', env, '--json'];
  const needsShell = process.platform === 'win32' && !/\.(exe|com)$/i.test(file);
  const quote = (x) => (needsShell && /[\s&|<>^"]/.test(x) ? `"${x.replace(/"/g, '')}"` : x);
  const result = spawnSync(needsShell ? quote(file) : file, needsShell ? args.map(quote) : args, {
    encoding: 'utf8', shell: needsShell, timeout: TIMEOUT_MS, env: process.env, cwd: projectRoot(),
  });
  if (result.error) return { ok: false, reason: `could not run the thonnas CLI (${result.error.code || result.error.message})` };
  if (result.status !== 0) {
    const text = `${result.stderr || ''}${result.stdout || ''}`.trim();
    if (result.status !== 3 && /unknown (sub)?command|too many arguments|unknown option/i.test(text)) return { ok: true, skip: true };
    return { ok: false, reason: text || `thonnas config backend exited ${result.status}` };
  }
  try {
    const parsed = JSON.parse(result.stdout);
    const b = parsed?.backend;
    if (!b || typeof b.id !== 'string') throw new Error('shape');
    return { ok: true, backend: b };
  } catch {
    return { ok: false, reason: 'the thonnas CLI returned unreadable output for the secret backend' };
  }
}

// @intent Bring the selected backend up before any secret is read. Returns an error string, or undefined when it is ready.
function startBackend(opts, backend) {
  const services = backend.prerequisites?.composeServices ?? [];
  const startScript = backend.prerequisites?.startScript;
  const label = `secret backend "${backend.id}"`;
  if (startScript) {
    // @intent The script path comes from provider code: it must be a plain project-relative path (no absolute, no .., not an option)
    if (typeof startScript !== 'string' || path.isAbsolute(startScript) || startScript.startsWith('-') || startScript.split(/[\\/]/).includes('..')) {
      return `${label} declared an unsafe start script path; refusing to run it.`;
    }
    console.error(`with-secrets: starting ${label} (${startScript})...`);
    const r = spawnSync(bashFile(), [startScript], { cwd: projectRoot(), env: process.env, stdio: 'inherit', timeout: PREREQ_TIMEOUT_SEC * 1000 });
    if (r.error || r.status !== 0) return `${label} did not start (${startScript} ${r.error ? r.error.code || r.error.message : `exited ${r.status}`}). Services: ${services.join(', ') || 'n/a'}.`;
    return undefined;
  }
  if (services.length === 0) return undefined;
  console.error(`with-secrets: starting ${label}: ${services.join(', ')}...`);
  const r = runFixed(prerequisiteCommand(opts.command, services), { timeoutMs: (PREREQ_TIMEOUT_SEC + 30) * 1000, inherit: true });
  if (r.error || r.status !== 0) return `${label} is not healthy: ${services.join(', ')} did not start (${r.error ? r.error.code || r.error.message : `exit ${r.status}`}).`;
  return undefined;
}

function cliInvocation() {
  const bin = process.env.THONNAS_BIN;
  if (bin) {
    let extra = [];
    try {
      const parsed = JSON.parse(process.env.THONNAS_BIN_ARGS || '[]');
      if (Array.isArray(parsed)) extra = parsed.filter((a) => typeof a === 'string');
    } catch {
      /* ignore */
    }
    return { file: bin, lead: extra };
  }
  return { file: 'thonnas', lead: [] };
}

// @intent Run the CLI with fixed args; Windows .cmd/extensionless shims need a shell, args are fixed literals so nothing is injectable
function readSecrets(env) {
  const { file, lead } = cliInvocation();
  const args = [...lead, 'config', 'get', '--secrets', '--reveal', '--env', env, '--format', 'json'];
  const needsShell = process.platform === 'win32' && !/\.(exe|com)$/i.test(file);
  const quote = (s) => (needsShell && /[\s&|<>^"]/.test(s) ? `"${s.replace(/"/g, '')}"` : s);
  const result = spawnSync(needsShell ? quote(file) : file, needsShell ? args.map(quote) : args, {
    encoding: 'utf8',
    shell: needsShell,
    timeout: TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
    env: process.env,
    cwd: projectRoot(),
  });
  if (result.error) {
    return { ok: false, reason: result.error.code === 'ETIMEDOUT' ? 'the secret read timed out' : `could not run the thonnas CLI (${result.error.code || result.error.message})` };
  }
  if (result.status !== 0) {
    const hint = (result.stderr || '').trim();
    return { ok: false, reason: hint || `thonnas config get --secrets exited ${result.status}` };
  }
  try {
    const parsed = JSON.parse(result.stdout);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.components !== 'object') throw new Error('shape');
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, reason: 'the thonnas CLI returned unreadable output for secrets' };
  }
}

function runCommand(command, env) {
  let [file, ...args] = command;
  // @intent On Windows a non-.exe command (a bash shim or script found on PATH by the calling shell) cannot be started directly: let bash run it with the same fixed args
  if (process.platform === 'win32' && !/\.(exe|com)$/i.test(file)) {
    if (fs.existsSync(`${file}.exe`)) {
      file = `${file}.exe`;
    } else {
      // Git's bash (never a bare `bash`, which may resolve to WSL's launcher)
      const gitBash = process.env.EXEPATH ? path.join(process.env.EXEPATH, 'bin', 'bash.exe') : '';
      args = ['-c', 'exec "$0" "$@"', file, ...args];
      file = gitBash && fs.existsSync(gitBash) ? gitBash : 'bash';
    }
  }
  const child = spawn(file, args, { stdio: 'inherit', env });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
  child.on('error', (e) => {
    console.error(`with-secrets: cannot run ${file}: ${e.code || e.message}`);
    process.exit(127);
  });
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

// @intent Names the mapping file declares, to warn (names only) about drift between it and the CLI output
function mappedNames(composeFile) {
  try {
    return new Set([...fs.readFileSync(composeFile, 'utf8').matchAll(/\$\{(THONNAS_SECRET__[A-Za-z0-9_]+):-\}/g)].map((m) => m[1]));
  } catch {
    return new Set();
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.command.length === 0) {
    console.error('with-secrets: usage: --env <env> --secrets-compose <file> -- <command...>');
    process.exit(2);
  }
  const marked = markerExists(opts.env);
  if (!marked) {
    console.warn(`with-secrets: no secret injection marker for "${opts.env}" (keychain not active); starting without injection.`);
    return runCommand(opts.command, process.env);
  }
  const be = readBackend(opts.env);
  if (!be.ok) {
    console.error(`with-secrets: cannot determine the secret backend for "${opts.env}"; not starting containers.\n${be.reason}`);
    process.exit(3);
  }
  const needsStart = !be.skip && be.backend.ready === false && ((be.backend.prerequisites?.composeServices?.length ?? 0) > 0 || be.backend.prerequisites?.startScript);
  if (needsStart) {
    const failure = startBackend(opts, be.backend);
    if (failure) {
      console.error(`with-secrets: ${failure}\nNot starting containers.`);
      process.exit(3);
    }
  }
  const read = readSecrets(opts.env);
  if (!read.ok) {
    // Marker present: env files hold no secrets, so starting would give containers empty secrets. Stop.
    console.error(`with-secrets: cannot read secrets for "${opts.env}"; not starting containers.\n${read.reason}`);
    process.exit(3);
  }
  if (read.data.filesContainSecrets === true) {
    // Marker present means the env files were written WITHOUT secrets; starting now would give containers empty secrets
    console.error(`with-secrets: env files for "${opts.env}" omit secrets but the secret store is no longer active (check THONNAS_PLAINTEXT_SECRET_FILES and the keychain); not starting containers.\nRun 'thonnas config resolve --env ${opts.env}' and try again.`);
    process.exit(3);
  }

  const childEnv = { ...process.env };
  const injected = new Set();
  for (const [instanceKey, vars] of Object.entries(read.data.components)) {
    for (const [name, value] of Object.entries(vars)) {
      if (typeof value !== 'string') continue;
      const key = `THONNAS_SECRET__${slugFor(instanceKey)}__${name}`;
      childEnv[key] = value;
      injected.add(key);
    }
  }
  const mapped = mappedNames(opts.secretsCompose);
  const unmapped = [...injected].filter((k) => !mapped.has(k));
  if (unmapped.length > 0) {
    console.warn(`with-secrets: ${unmapped.length} secret variable(s) have no compose mapping (rebuild with 'thonnas build'): ${unmapped.map((k) => k.replace('THONNAS_SECRET__', '')).join(', ')}`);
  }
  return runCommand(opts.secretsCompose ? insertComposeFile(opts.command, opts.secretsCompose) : opts.command, childEnv);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) main();

