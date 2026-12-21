'use strict';

// @intent Verify git clone access via git ls-remote with a temporary GIT_ASKPASS helper
const fs = require('fs');
const os = require('os');
const path = require('path');
const { envValue, runTool, finish } = require('./verify-common');

const AUTH_FAILURE = /Authentication failed|could not read Username|could not read Password|error: (?:The requested URL returned|RPC failed; HTTP) (?:error: )?401|returned error: 401|Invalid username or password|Repository not found/i;

// @intent Write a POSIX askpass helper that echoes env vars, so the password never touches disk
function writeAskpass(dir) {
  const file = path.join(dir, 'askpass.sh');
  fs.writeFileSync(
    file,
    '#!/bin/sh\ncase "$1" in\n  *sername*) printf "%s\\n" "$VERIFY_GIT_USER" ;;\n  *) printf "%s\\n" "$VERIFY_GIT_PASS" ;;\nesac\n',
    { mode: 0o700 },
  );
  return process.platform === 'win32' ? file.replace(/\\/g, '/') : file;
}

// @intent Run ls-remote and map the outcome to [exitCode, message]; cleanup is the caller's finally
async function check(url, username, password, dir) {
  const env = {
    ...process.env,
    GIT_ASKPASS: writeAskpass(dir),
    GIT_TERMINAL_PROMPT: '0',
    VERIFY_GIT_USER: username,
    VERIFY_GIT_PASS: password,
  };
  delete env.GIT_CLONE_PASSWORD;
  delete env.SECRET__GIT_CLONE_PASSWORD;
  const result = await runTool('git', ['ls-remote', '--heads', url], env);
  if (result.missing) return [2, 'Could not verify: git was not found on PATH'];
  if (result.unsupported) return [2, 'Could not verify: repository URL has unsupported characters'];
  if (result.timedOut) return [2, 'Could not verify: git timed out (network?)'];
  if (result.code === 0) return [0, 'Git access to the repository works'];
  if (AUTH_FAILURE.test(result.stderr)) return [1, 'Git rejected the credentials or the repository was not found'];
  return [2, 'Could not verify: git failed (network or configuration problem)'];
}

async function main() {
  const url = envValue('THONNAS_COMPOSE_GIT_REPO_URL');
  if (!url) return [2, 'Could not verify: THONNAS_COMPOSE_GIT_REPO_URL is not set'];
  const password = envValue('GIT_CLONE_PASSWORD');
  const username = envValue('THONNAS_COMPOSE_GIT_USERNAME') || 'git';
  let dir = '';
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-git-'));
    return await check(url, username, password, dir);
  } finally {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

main()
  .catch(() => [2, 'Could not verify: unexpected error'])
  .then(([code, message]) => finish(code, message));

