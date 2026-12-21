/**
 * Journeys Impact Hooks Integration Tests (US-9)
 *
 * Tests `thonnas journeys impact --include-hooks ...`/`--strict` end-to-end against a real git
 * fixture with a real reference hook — no lib-class mocking, same convention as
 * journeys-impact-command.test.ts. Proves a hook is discovered and merged with zero core-CLI
 * code changes beyond this phase's own registry/wiring (feature.md Success Criterion 4).
 */

import { JourneysImpactCommand } from '../../src/commands/journeys/impact';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { getTestEmptyGitTemplateDir } from '../helpers/test-workspace';

describe('Journeys Impact Hooks Integration', () => {
  let tempDir: string;
  let originalCwd: string;

  function git(cmd: string): void {
    execSync(`git ${cmd}`, { cwd: tempDir, stdio: 'ignore' });
  }

  beforeEach(async () => {
    // @intent process.exitCode leaks across Jest-worker-shared test files (Phase 1/2's L-7) —
    // reset from this file's first draft
    process.exitCode = undefined;
    originalCwd = process.cwd();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-journeys-impact-hooks-'));
    const env = { ...process.env, GIT_TEMPLATE_DIR: await getTestEmptyGitTemplateDir() };
    git('init');
    execSync('git config user.email "test@test.com"', { cwd: tempDir, stdio: 'ignore', env });
    execSync('git config user.name "Test User"', { cwd: tempDir, stdio: 'ignore', env });
    process.chdir(tempDir);
  });

  afterEach(async () => {
    process.chdir(originalCwd);
    await fs.remove(tempDir);
    process.exitCode = undefined;
  });

  /** @intent The minimal reference hook (feature.md Success Criterion 4) — lexical technique,
   * component-local, flags a fixed journey id whenever the hook is invoked at all (the
   * component-local footprint gate already ensures it's only invoked when the diff touches
   * this component). */
  function writeReferenceHookComponent(key: string, journeyId: string, flagsJourney: boolean): void {
    const dir = path.join(tempDir, 'components', key);
    fs.mkdirpSync(path.join(dir, 'src'));
    fs.writeJsonSync(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/${key}`,
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
        'config.thonnas.handlers': {
          'journeys-impact': {
            scope: 'component-local',
            technique: 'lexical',
            speed_hint: 'fast',
            handler: 'journeys-impact-hook.js#check',
          },
        },
      },
    });
    fs.writeJsonSync(path.join(dir, 'thonnas-journeys.json'), {
      journeys: [
        {
          id: journeyId,
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          // @intent owned_paths deliberately does NOT match src/** — proves the hook, not the
          // baseline AST/owned_paths detection, is what flags this journey
          owned_paths: ['docs/**'],
          status: 'active',
        },
      ],
    });
    fs.writeFileSync(
      path.join(dir, 'journeys-impact-hook.js'),
      flagsJourney
        ? `exports.check = (payload) => ({ touchedJourneyIds: ['${journeyId}'] });`
        : `exports.check = () => { throw new Error('reference hook deliberately fails'); };`,
      'utf8',
    );
    fs.writeFileSync(path.join(dir, 'src', 'index.ts'), `export function run() { return 1; }\n`, 'utf8');
  }

  function writeProjectWideHookComponent(key: string, journeyId: string): void {
    const dir = path.join(tempDir, 'components', key);
    fs.mkdirpSync(dir);
    fs.writeJsonSync(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/${key}`,
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
        'config.thonnas.handlers': {
          'journeys-impact': {
            scope: 'project-wide',
            technique: 'semantic',
            speed_hint: 'slow',
            handler: 'journeys-impact-hook.js#check',
          },
        },
      },
    });
    fs.writeJsonSync(path.join(dir, 'thonnas-journeys.json'), {
      journeys: [
        {
          id: journeyId,
          actor: { type: 'person' },
          scope: 'project',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: ['docs/**'],
          status: 'active',
        },
      ],
    });
    fs.writeFileSync(
      path.join(dir, 'journeys-impact-hook.js'),
      `exports.check = () => ({ touchedJourneyIds: ['${journeyId}'] });`,
      'utf8',
    );
  }

  function commit(): void {
    git('add -A');
    git('commit -q -m init');
  }

  it('discovers and merges the reference hook with zero core-CLI changes (AC-9.1, AC-9.3, AC-9.6, Success Criterion 4)', async () => {
    writeReferenceHookComponent('alpha', 'alpha.hook.journey', true);
    commit();
    fs.writeFileSync(path.join(tempDir, 'components', 'alpha', 'src', 'index.ts'), `export function run() { return 999; }\n`, 'utf8');

    const command = new JourneysImpactCommand({ projectRoot: tempDir, json: true });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await command.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.directly_touched).toContain('alpha.hook.journey');
      expect(payload.detected_by['alpha.hook.journey']).toContain('@thonnas/alpha');
    } finally {
      logSpy.mockRestore();
    }
  });

  async function runWithCoverageHook(claims: boolean): Promise<{ directly_touched: string[]; undeclared: string[] }> {
    writeReferenceHookComponent('alpha', 'alpha.hook.journey', true);
    fs.writeFileSync(
      path.join(tempDir, 'components', 'alpha', 'journeys-impact-hook.js'),
      claims
        ? `exports.check = (p) => ({ touchedJourneyIds: ['alpha.hook.journey'], coveredFiles: p.changedFiles });`
        : `exports.check = () => ({ touchedJourneyIds: ['alpha.hook.journey'] });`,
      'utf8',
    );
    commit();
    fs.writeFileSync(path.join(tempDir, 'components', 'alpha', 'src', 'index.ts'), `export function run() { return 999; }
`, 'utf8');
    const command = new JourneysImpactCommand({ projectRoot: tempDir, json: true, waive: true });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await command.execute();
      return JSON.parse(logSpy.mock.calls[0][0] as string);
    } finally {
      logSpy.mockRestore();
    }
  }

  it('removes files a hook claims via coveredFiles from undeclared', async () => {
    const payload = await runWithCoverageHook(true);
    expect(payload.directly_touched).toContain('alpha.hook.journey');
    expect(payload.undeclared).toEqual([]);
  });

  it('leaves undeclared untouched when a hook does not return coveredFiles', async () => {
    const payload = await runWithCoverageHook(false);
    expect(payload.directly_touched).toContain('alpha.hook.journey');
    expect(payload.undeclared.length).toBeGreaterThan(0);
  });

  it('merges a mixed two-hook fixture: one succeeds, one fails, the first still merges correctly (AC-9.4)', async () => {
    writeReferenceHookComponent('alpha', 'alpha.hook.journey', true);
    writeReferenceHookComponent('beta', 'beta.hook.journey', false);
    commit();
    fs.writeFileSync(path.join(tempDir, 'components', 'alpha', 'src', 'index.ts'), `export function run() { return 999; }\n`, 'utf8');
    fs.writeFileSync(path.join(tempDir, 'components', 'beta', 'src', 'index.ts'), `export function run() { return 999; }\n`, 'utf8');

    const command = new JourneysImpactCommand({ projectRoot: tempDir, json: true });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await command.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.directly_touched).toContain('alpha.hook.journey');
      expect(payload.directly_touched).not.toContain('beta.hook.journey');
    } finally {
      logSpy.mockRestore();
    }
  });

  it('--include-hooks component-scoped excludes a project-wide hook entirely (AC-9.5)', async () => {
    writeReferenceHookComponent('alpha', 'alpha.hook.journey', true);
    writeProjectWideHookComponent('gamma', 'gamma.hook.journey');
    commit();
    fs.writeFileSync(path.join(tempDir, 'components', 'alpha', 'src', 'index.ts'), `export function run() { return 999; }\n`, 'utf8');

    const scoped = new JourneysImpactCommand({ projectRoot: tempDir, json: true, includeHooks: 'component-scoped' });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await scoped.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.directly_touched).toContain('alpha.hook.journey');
      expect(payload.directly_touched).not.toContain('gamma.hook.journey');
    } finally {
      logSpy.mockRestore();
    }
  });

  it('--include-hooks all includes an eligible project-wide hook regardless of footprint (AC-9.5)', async () => {
    writeReferenceHookComponent('alpha', 'alpha.hook.journey', true);
    writeProjectWideHookComponent('gamma', 'gamma.hook.journey');
    commit();
    fs.writeFileSync(path.join(tempDir, 'components', 'alpha', 'src', 'index.ts'), `export function run() { return 999; }\n`, 'utf8');

    const command = new JourneysImpactCommand({ projectRoot: tempDir, json: true, includeHooks: 'all' });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await command.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.directly_touched).toContain('gamma.hook.journey');
    } finally {
      logSpy.mockRestore();
    }
  });

  it('--include-hooks none runs no hooks at all, confirming baseline-only behavior is still reachable', async () => {
    writeReferenceHookComponent('alpha', 'alpha.hook.journey', true);
    commit();
    fs.writeFileSync(path.join(tempDir, 'components', 'alpha', 'src', 'index.ts'), `export function run() { return 999; }\n`, 'utf8');

    const command = new JourneysImpactCommand({ projectRoot: tempDir, json: true, includeHooks: 'none', waive: true });
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await command.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.directly_touched).not.toContain('alpha.hook.journey');
    } finally {
      logSpy.mockRestore();
    }
  });

  it('--strict propagates a failed hook as a command failure, and degrades silently without it (AC-9.4)', async () => {
    writeReferenceHookComponent('beta', 'beta.hook.journey', false);
    commit();
    fs.writeFileSync(path.join(tempDir, 'components', 'beta', 'src', 'index.ts'), `export function run() { return 999; }\n`, 'utf8');

    const strictCommand = new JourneysImpactCommand({ projectRoot: tempDir, quiet: true, strict: true });
    await strictCommand.execute();
    expect(process.exitCode).toBe(1);

    process.exitCode = undefined;
    const defaultCommand = new JourneysImpactCommand({ projectRoot: tempDir, quiet: true, waive: true });
    await defaultCommand.execute();
    expect(process.exitCode).not.toBe(1);
  });
});

