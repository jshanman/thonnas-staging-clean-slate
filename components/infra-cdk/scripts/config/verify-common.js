'use strict';

// Shared helpers for verify scripts. Contract: exit 0 valid, 1 invalid, 2 could not verify;
// first stdout line is a short human message; secret values are never printed.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const DEFAULT_TIMEOUT_MS = 25000;

// @intent Read a value from env, also accepting the SECRET__ prefixed form
function envValue(name) {
  const direct = process.env[name];
  if (direct && String(direct).trim()) return String(direct).trim();
  const prefixed = process.env[`SECRET__${name}`];
  if (prefixed && String(prefixed).trim()) return String(prefixed).trim();
  return '';
}

// @intent Resolve the verify timeout from THONNAS_VERIFY_TIMEOUT_MS, else a default under 30s
function timeoutMs() {
  const n = Number(process.env.THONNAS_VERIFY_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_TIMEOUT_MS;
}

// @intent Find an executable on PATH (honoring PATHEXT on Windows); return null when absent
function findOnPath(name, env) {
  const dirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const exts =
    process.platform === 'win32'
      ? String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
      : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // keep looking
      }
    }
  }
  return null;
}

// @intent Run a tool without a shell; resolves {code, stdout, stderr, missing, timedOut}
function runTool(name, args, env) {
  return new Promise((resolve) => {
    const file = findOnPath(name, env);
    if (!file) return resolve({ missing: true, code: null, stdout: '', stderr: '' });
    let cmd = file;
    let cmdArgs = args;
    if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(file)) {
      // Node cannot execFile batch files directly; args here are fixed or validated, never secrets
      if (args.some((a) => /[&|<>^%"\r\n]/.test(a))) {
        return resolve({ missing: false, code: null, stdout: '', stderr: 'unsupported argument', unsupported: true });
      }
      cmd = process.env.ComSpec || 'cmd.exe';
      cmdArgs = ['/d', '/s', '/c', file, ...args];
    }
    execFile(
      cmd,
      cmdArgs,
      { env, timeout: timeoutMs(), windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout: String(stdout), stderr: String(stderr) });
        resolve({
          code: typeof error.code === 'number' ? error.code : null,
          missing: error.code === 'ENOENT',
          timedOut: Boolean(error.killed) || error.signal === 'SIGTERM',
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
        });
      },
    );
  });
}

// @intent Print one message line (never secrets) and exit with the contract code
function finish(code, message) {
  process.stdout.write(`${message}\n`);
  process.exit(code);
}

module.exports = { envValue, runTool, finish, timeoutMs };

