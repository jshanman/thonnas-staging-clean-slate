/**
 * Test Impacted Command Integration Tests
 *
 * Tests `thonnas test impacted` end-to-end against a real git fixture with real journeys and
 * real scripts/test.sh files — no mocking.
 */

import { TestImpactedCommand } from '../../src/commands/test/impacted';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { getTestEmptyGitTemplateDir } from '../helpers/test-workspace';

describe('Test Impacted Command Integration', () => {
  let tempDir: string;
  let originalCwd: string;

  function git(cmd: string): void {
    execSync(`git ${cmd}`, { cwd: tempDir, stdio: 'ignore' });
  }

  beforeEach(async () => {
    // @intent process.exitCode global-state leak across Jest-worker-shared files (L-7) —
    // reset from this file's first draft
    process.exitCode = undefined;
    originalCwd = process.cwd();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-test-impacted-test-'));
    const env = { ...process.env, GIT_TEMPLATE_DIR: await getTestEmptyGitTemplateDir() };
    execSync('git init -b main', { cwd: tempDir, stdio: 'ignore', env });
    execSync('git config user.email "test@test.com"', { cwd: tempDir, stdio: 'ignore', env });
    execSync('git config user.name "Test User"', { cwd: tempDir, stdio: 'ignore', env });
    process.chdir(tempDir);
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    await fs.remove(tempDir);
    process.exitCode = undefined;
  });

  function writeComponent(key: string, journeyId: string, ownedGlob: string, testScriptBody: string): void {
    const dir = path.join(tempDir, 'components', key);
    fs.mkdirpSync(path.join(dir, 'scripts'));
    fs.mkdirpSync(path.join(dir, 'src'));
    fs.writeJsonSync(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/${key}`,
      version: '1.0.0',
      thonnas: { package_type: 'component' },
    });
    // @intent use_case_ids kept unique per journey (not a shared 'uc') -- journeys-impact.ts's
    // @usecase matching now fans out across ALL journeys declaring the same name, so a shared
    // name across these fixture components would cross-attribute one component's annotated
    // change to the other's journey too, defeating this file's own per-journey assertions.
    const useCaseId = `${journeyId}-uc`;
    fs.writeJsonSync(path.join(dir, 'thonnas-journeys.json'), {
      journeys: [
        {
          id: journeyId,
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: [useCaseId],
          owned_paths: [ownedGlob],
          status: 'active',
        },
      ],
    });
    fs.writeFileSync(path.join(dir, 'src', 'index.ts'), `// @usecase ${useCaseId}\nexport function run() { return 1; }\n`, 'utf8');
    const scriptPath = path.join(dir, 'scripts', 'test.sh');
    fs.writeFileSync(scriptPath, testScriptBody, 'utf8');
    fs.chmodSync(scriptPath, 0o755);
  }

  it('runs only the test for the impacted journey and exits 0', async () => {
    writeComponent('demo', 'demo.ok', 'src/**', '#!/usr/bin/env bash\nexit 0\n');
    git('add -A');
    git('commit -q -m init');
    fs.writeFileSync(
      path.join(tempDir, 'components', 'demo', 'src', 'index.ts'),
      '// @usecase demo.ok-uc\nexport function run() { return 999; }\n',
      'utf8',
    );

    const command = new TestImpactedCommand({ projectRoot: tempDir, quiet: true });
    await command.execute();
    expect(process.exitCode).not.toBe(1);
  });

  it('reports a mixed pass/fail result across two impacted journeys in one run (L-6)', async () => {
    writeComponent('a', 'a.journey', 'src/**', '#!/usr/bin/env bash\nexit 0\n');
    writeComponent('b', 'b.journey', 'src/**', '#!/usr/bin/env bash\nexit 1\n');
    git('add -A');
    git('commit -q -m init');
    fs.writeFileSync(
      path.join(tempDir, 'components', 'a', 'src', 'index.ts'),
      '// @usecase a.journey-uc\nexport function run() { return 999; }\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(tempDir, 'components', 'b', 'src', 'index.ts'),
      '// @usecase b.journey-uc\nexport function run() { return 999; }\n',
      'utf8',
    );

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const command = new TestImpactedCommand({ projectRoot: tempDir, json: true });
      await command.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.touched_journeys.sort()).toEqual(['a.journey', 'b.journey']);
      const byId = Object.fromEntries(payload.results.map((r: { journeyId: string; success: boolean }) => [r.journeyId, r.success]));
      expect(byId['a.journey']).toBe(true);
      expect(byId['b.journey']).toBe(false);
      expect(process.exitCode).toBe(1);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('exits 0 with a success message when no journeys are impacted', async () => {
    writeComponent('demo', 'demo.ok', 'src/**', '#!/usr/bin/env bash\nexit 0\n');
    git('add -A');
    git('commit -q -m init');
    // @intent no uncommitted changes at all — nothing should be impacted
    const command = new TestImpactedCommand({ projectRoot: tempDir, quiet: true });
    await command.execute();
    expect(process.exitCode).not.toBe(1);
  });

  it('respects an explicit --base over auto-detected merge-base', async () => {
    writeComponent('demo', 'demo.ok', 'src/**', '#!/usr/bin/env bash\nexit 0\n');
    git('add -A');
    git('commit -q -m init');
    const firstCommit = execSync('git rev-parse HEAD', { cwd: tempDir }).toString().trim();
    fs.writeFileSync(
      path.join(tempDir, 'components', 'demo', 'src', 'index.ts'),
      '// @usecase demo.ok-uc\nexport function run() { return 2; }\n',
      'utf8',
    );
    git('add -A');
    git('commit -q -m "second commit"');

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const command = new TestImpactedCommand({ projectRoot: tempDir, json: true, base: firstCommit });
      await command.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.base).toBe(firstCommit);
      expect(payload.touched_journeys).toContain('demo.ok');
    } finally {
      logSpy.mockRestore();
    }
  });
});

