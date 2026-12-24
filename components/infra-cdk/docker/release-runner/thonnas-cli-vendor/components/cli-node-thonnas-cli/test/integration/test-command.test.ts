/**
 * Test Command Integration Tests
 *
 * Tests `thonnas test` end-to-end against real fixture components with real
 * scripts/test.sh / scripts/test.<suite>.sh files — no mocking, real process execution.
 */

import { TestCommand } from '../../src/commands/test';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { getTestEmptyGitTemplateDir } from '../helpers/test-workspace';

describe('Test Command Integration', () => {
  let tempDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    // @intent process.exitCode is global Node state leaking across Jest-worker-shared test
    // files (Phase 2 learnings L-7) — reset from this file's first draft, not after a
    // full-suite run catches its absence
    process.exitCode = undefined;
    originalCwd = process.cwd();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-test-command-test-'));
    const env = { ...process.env, GIT_TEMPLATE_DIR: await getTestEmptyGitTemplateDir() };
    execSync('git init', { cwd: tempDir, stdio: 'ignore', env });
    execSync('git config user.email "test@test.com"', { cwd: tempDir, stdio: 'ignore', env });
    execSync('git config user.name "Test User"', { cwd: tempDir, stdio: 'ignore', env });
    process.chdir(tempDir);
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    await fs.remove(tempDir);
    process.exitCode = undefined;
  });

  function writeComponent(key: string, scriptName: string, scriptBody: string): void {
    const dir = path.join(tempDir, 'components', key);
    fs.mkdirpSync(path.join(dir, 'scripts'));
    fs.writeJsonSync(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/${key}`,
      version: '1.0.0',
      thonnas: { package_type: 'component' },
    });
    const scriptPath = path.join(dir, 'scripts', scriptName);
    fs.writeFileSync(scriptPath, scriptBody, 'utf8');
    fs.chmodSync(scriptPath, 0o755);
  }

  it('selects scripts/test.<suite>.sh over scripts/test.sh when --suite is passed (AC-6.2)', async () => {
    writeComponent('demo', 'test.unit.sh', '#!/usr/bin/env bash\necho "unit suite ran"\nexit 0\n');
    writeComponent('demo', 'test.sh', '#!/usr/bin/env bash\necho "fallback ran"\nexit 1\n');
    const command = new TestCommand({ projectRoot: tempDir, suite: 'unit', quiet: true });
    await command.execute();
    expect(process.exitCode).not.toBe(1);
  });

  it('falls back to scripts/test.sh when --suite is omitted (AC-6.2)', async () => {
    writeComponent('demo', 'test.sh', '#!/usr/bin/env bash\necho "fallback ran"\nexit 0\n');
    const command = new TestCommand({ projectRoot: tempDir, quiet: true });
    await command.execute();
    expect(process.exitCode).not.toBe(1);
  });

  it('exits nonzero when a script fails', async () => {
    writeComponent('demo', 'test.sh', '#!/usr/bin/env bash\nexit 1\n');
    const command = new TestCommand({ projectRoot: tempDir, quiet: true });
    await command.execute();
    expect(process.exitCode).toBe(1);
  });

  it('reports a mixed pass/fail result across two components (L-6)', async () => {
    writeComponent('a', 'test.sh', '#!/usr/bin/env bash\nexit 0\n');
    writeComponent('b', 'test.sh', '#!/usr/bin/env bash\nexit 1\n');
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const command = new TestCommand({ projectRoot: tempDir, continueOnError: true, json: true });
      await command.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.success).toBe(1);
      expect(payload.failed).toBe(1);
      expect(process.exitCode).toBe(1);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('passes --journey/--grep through to the script literally, never shell-interpreted (AC-6.3)', async () => {
    writeComponent(
      'demo',
      'test.sh',
      '#!/usr/bin/env bash\nif [ "$1" = "--journey" ] && [ "$2" = "a.b; echo pwned" ]; then echo "received literal arg"; exit 0; else exit 1; fi\n',
    );
    const command = new TestCommand({
      projectRoot: tempDir,
      quiet: true,
      extraArgs: ['--journey', 'a.b; echo pwned'],
    });
    await command.execute();
    expect(process.exitCode).not.toBe(1);
  });
});

