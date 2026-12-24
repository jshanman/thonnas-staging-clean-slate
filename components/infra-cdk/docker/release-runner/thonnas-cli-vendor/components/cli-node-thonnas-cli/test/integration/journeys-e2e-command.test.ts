/**
 * Journeys e2e Command Integration Tests (Phase 6, US-15).
 *
 * Real disposable fixtures and real bash script execution — no mocking, matching this
 * codebase's established `src/lib/journeys/` family convention.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { JourneysE2ECommand } from '../../src/commands/test/e2e';
import { computeJourneysImpact } from '../../src/lib/journeys/journeys-impact';

describe('Journeys e2e Command Integration', () => {
  let tempDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    process.exitCode = undefined;
    originalCwd = process.cwd();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-journeys-e2e-test-'));
    process.chdir(tempDir);
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    await fs.remove(tempDir);
    process.exitCode = undefined;
  });

  async function writeJourney(
    dir: string,
    journeyId: string,
    scope: 'module' | 'component' | 'lib' | 'project',
    ownedGlob: string,
  ): Promise<void> {
    await fs.writeJson(path.join(dir, 'thonnas-journeys.json'), {
      journeys: [
        {
          id: journeyId,
          actor: { type: 'person' },
          scope,
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: [ownedGlob],
          status: 'active',
        },
      ],
    });
  }

  function e2eSpecPath(dir: string, journeyId: string, scope: string): string {
    return scope === 'project'
      ? path.join(dir, 'project', 'tests', 'e2e', 'journeys', `${journeyId}.e2e.sh`)
      : path.join(dir, 'test', 'e2e', 'journeys', `${journeyId}.e2e.sh`);
  }

  async function writeSpec(dir: string, journeyId: string, scope: string, exitCode: number): Promise<void> {
    const specPath = e2eSpecPath(dir, journeyId, scope);
    await fs.mkdirp(path.dirname(specPath));
    await fs.writeFile(specPath, `#!/usr/bin/env bash\nexit ${exitCode}\n`, 'utf8');
  }

  async function writeComponentUnit(name: string): Promise<string> {
    const dir = path.join(tempDir, 'components', name);
    await fs.mkdirp(dir);
    await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/${name}`,
      version: '1.0.0',
      thonnas: { package_type: 'component' },
    });
    return dir;
  }

  async function writeLibUnit(key: string): Promise<string> {
    const dir = path.join(tempDir, '.thonnas', 'libs', key);
    await fs.mkdirp(dir);
    await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/${key}`,
      version: '1.0.0',
      thonnas: { package_type: 'lib' },
    });
    return dir;
  }

  it('reports a passing journey e2e spec and exits 0', async () => {
    const dir = await writeComponentUnit('passing-component');
    await writeJourney(dir, 'passing.journey', 'component', 'src/**');
    await writeSpec(dir, 'passing.journey', 'component', 0);

    const cmd = new JourneysE2ECommand({ projectRoot: tempDir, quiet: true });
    await cmd.execute();

    expect(process.exitCode).not.toBe(1);
  });

  it('reports a failing journey e2e spec and exits 1', async () => {
    const dir = await writeComponentUnit('failing-component');
    await writeJourney(dir, 'failing.journey', 'component', 'src/**');
    await writeSpec(dir, 'failing.journey', 'component', 1);

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const cmd = new JourneysE2ECommand({ projectRoot: tempDir, json: true });
      await cmd.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      const entry = payload.unit_scoped.find((e: { journeyId: string }) => e.journeyId === 'failing.journey');
      expect(entry.found).toBe(true);
      expect(entry.passed).toBe(false);
      expect(process.exitCode).toBe(1);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('reports a missing spec as found:false, distinct from a failure, and does not itself exit nonzero', async () => {
    const dir = await writeComponentUnit('missing-spec-component');
    await writeJourney(dir, 'missing.journey', 'component', 'src/**');
    // @intent Deliberately no writeSpec call — the spec file is never created

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const cmd = new JourneysE2ECommand({ projectRoot: tempDir, json: true });
      await cmd.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      const entry = payload.unit_scoped.find((e: { journeyId: string }) => e.journeyId === 'missing.journey');
      expect(entry.found).toBe(false);
      expect(entry.passed).toBe(false);
      // @intent A missing spec is journeys validate's missing-e2e finding's concern, not this
      // command's own exit code (AC-15.4) — it must not fail just because nothing was found
      expect(process.exitCode).not.toBe(1);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('exercises all four unit kinds — module, component, lib, and project — in one run', async () => {
    // @intent This fixture specifically proves Phase 6's project-scope discovery fix works
    // through the real command, not just in journey-validator's own isolated unit tests
    const componentDir = await writeComponentUnit('multi-kind-component');
    await fs.writeJson(
      path.join(componentDir, 'thonnas-package.json'),
      {
        name: '@thonnas/multi-kind-component',
        version: '1.0.0',
        thonnas: { package_type: 'component', module_path: 'modules' },
      },
    );
    await writeJourney(componentDir, 'component.journey', 'component', 'src/**');
    await writeSpec(componentDir, 'component.journey', 'component', 0);

    const moduleDir = path.join(componentDir, 'modules', 'health');
    await fs.mkdirp(moduleDir);
    await fs.writeJson(path.join(moduleDir, 'thonnas-package.json'), {
      name: 'health',
      version: '1.0.0',
      thonnas: { package_type: 'module' },
    });
    await writeJourney(moduleDir, 'module.journey', 'module', 'src/**');
    await writeSpec(moduleDir, 'module.journey', 'module', 0);

    const libDir = await writeLibUnit('fixture-lib');
    await writeJourney(libDir, 'lib.journey', 'lib', 'src/**');
    await writeSpec(libDir, 'lib.journey', 'lib', 0);

    await writeJourney(tempDir, 'project.journey', 'project', 'components/**');
    await writeSpec(tempDir, 'project.journey', 'project', 0);

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const cmd = new JourneysE2ECommand({ projectRoot: tempDir, json: true });
      await cmd.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);

      const unitIds = payload.unit_scoped.map((e: { journeyId: string }) => e.journeyId);
      const projectIds = payload.project_scoped.map((e: { journeyId: string }) => e.journeyId);
      expect(unitIds.sort()).toEqual(['component.journey', 'lib.journey', 'module.journey']);
      expect(projectIds).toEqual(['project.journey']);
      expect(payload.unit_scoped.every((e: { passed: boolean }) => e.passed)).toBe(true);
      expect(payload.project_scoped.every((e: { passed: boolean }) => e.passed)).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('--only scopes execution to specific ids instead of the full discovered set', async () => {
    const dir = await writeComponentUnit('scoped-component');
    await fs.writeJson(path.join(dir, 'thonnas-journeys.json'), {
      journeys: [
        {
          id: 'a.journey',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: ['src/**'],
          status: 'active',
        },
        {
          id: 'b.journey',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: ['src/**'],
          status: 'active',
        },
      ],
    });
    await writeSpec(dir, 'a.journey', 'component', 0);
    await writeSpec(dir, 'b.journey', 'component', 0);

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const cmd = new JourneysE2ECommand({ projectRoot: tempDir, json: true, only: ['a.journey'] });
      await cmd.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.unit_scoped.map((e: { journeyId: string }) => e.journeyId)).toEqual(['a.journey']);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('composes with thonnas journeys impact\'s real touched-journey output (AC-15.2)', async () => {
    function git(cmd: string): void {
      execSync(`git ${cmd}`, { cwd: tempDir, stdio: 'ignore' });
    }

    const dir = await writeComponentUnit('composed-component');
    await writeJourney(dir, 'impacted.journey', 'component', 'src/owned/**');
    await writeSpec(dir, 'impacted.journey', 'component', 0);
    await fs.mkdirp(path.join(dir, 'src', 'owned'));
    await fs.writeFile(path.join(dir, 'src', 'owned', 'thing.ts'), 'export function f() { return 1; }\n', 'utf8');

    git('init -q');
    execSync('git config user.email t@t.com', { cwd: tempDir, stdio: 'ignore' });
    execSync('git config user.name t', { cwd: tempDir, stdio: 'ignore' });
    git('add -A');
    git('commit -q -m init');
    await fs.writeFile(path.join(dir, 'src', 'owned', 'thing.ts'), 'export function f() { return 999; }\n', 'utf8');

    const impactReport = await computeJourneysImpact(tempDir);
    expect(impactReport.directly_touched).toContain('impacted.journey');

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const cmd = new JourneysE2ECommand({
        projectRoot: tempDir,
        json: true,
        only: impactReport.directly_touched,
      });
      await cmd.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.unit_scoped.map((e: { journeyId: string }) => e.journeyId)).toEqual(['impacted.journey']);
      expect(payload.unit_scoped[0].passed).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  });
});

