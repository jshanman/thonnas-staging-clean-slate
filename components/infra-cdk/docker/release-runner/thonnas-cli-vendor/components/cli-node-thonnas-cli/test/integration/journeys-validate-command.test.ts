/**
 * Journeys Validate Command Integration Tests
 *
 * Tests the full `thonnas journeys validate` command flow end-to-end against a real fixture
 * project tree on disk (AC-5.1 through AC-5.7) — no lib-class mocking, this intentionally
 * exercises real discovery.ts/PackageValidator behavior.
 */

import { JourneysValidateCommand } from '../../src/commands/journeys/validate';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { getTestEmptyGitTemplateDir } from '../helpers/test-workspace';

describe('Journeys Validate Command Integration', () => {
  let tempDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    // @intent process.exitCode is global Node state; Jest reuses workers across test files, so
    // a prior file's leftover exitCode can leak in here if not reset explicitly (confirmed by a
    // full-suite run failing a test that passed in isolation)
    process.exitCode = undefined;
    originalCwd = process.cwd();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-journeys-validate-test-'));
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

  async function writeFixtureComponent(journeys?: unknown, sourceContent?: string): Promise<void> {
    const componentDir = path.join(tempDir, 'components', 'fixture-component');
    await fs.mkdirp(componentDir);
    await fs.writeJson(path.join(componentDir, 'thonnas-package.json'), {
      name: '@thonnas/fixture-component',
      version: '1.0.0',
      thonnas: { package_type: 'component' },
    });
    if (journeys !== undefined) {
      await fs.writeJson(path.join(componentDir, 'thonnas-journeys.json'), journeys);
    }
    if (sourceContent !== undefined) {
      await fs.mkdirp(path.join(componentDir, 'src'));
      await fs.writeFile(path.join(componentDir, 'src', 'index.ts'), sourceContent, 'utf8');
    }
  }

  it('exits 0 and reports success for a project with no journeys declared (AC-4.4)', async () => {
    await writeFixtureComponent(undefined);
    const command = new JourneysValidateCommand({ projectRoot: tempDir, quiet: true });
    await command.execute();
    expect(process.exitCode).not.toBe(1);
  });

  const DEAD_JOURNEY = {
    journeys: [
      {
        id: 'fixture.journey',
        actor: { type: 'person' },
        scope: 'component',
        steps: [{ id: 's1', description: 'x' }],
        use_case_ids: ['DeadFlow'],
        owned_paths: ['src/**'],
        status: 'active',
      },
    ],
  };

  it('exits nonzero when a journey has a dead use_case_id with zero @usecase references (AC-5.3, AC-5.5)', async () => {
    await writeFixtureComponent(DEAD_JOURNEY);
    const command = new JourneysValidateCommand({ projectRoot: tempDir, quiet: true });
    await command.execute();
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
  });

  it('exits 0 with --waive even when findings exist (AC-5.5)', async () => {
    await writeFixtureComponent(DEAD_JOURNEY);
    const command = new JourneysValidateCommand({ projectRoot: tempDir, quiet: true, waive: true });
    await command.execute();
    expect(process.exitCode).not.toBe(1);
  });

  it('emits a single JSON payload with findings when --json is passed (AC-5.6)', async () => {
    await writeFixtureComponent(DEAD_JOURNEY);
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const command = new JourneysValidateCommand({ projectRoot: tempDir, json: true });
      await command.execute();
      expect(logSpy).toHaveBeenCalledTimes(1);
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.ok).toBe(false);
      expect(Array.isArray(payload.findings)).toBe(true);
      expect(payload.findings.length).toBeGreaterThan(0);
    } finally {
      logSpy.mockRestore();
      process.exitCode = 0;
    }
  });

  it('reports a schema violation for a malformed thonnas-journeys.json (AC-5.1)', async () => {
    await writeFixtureComponent({ journeys: [{ id: 'incomplete' }] });
    const command = new JourneysValidateCommand({ projectRoot: tempDir, quiet: true });
    await command.execute();
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
  });


  // FEAT-001 P2 — feature members through the command (AC-14.3, AC-14.4)
  describe('feature members (FEAT-001 P2)', () => {
    async function writeNamedComponent(name: string, journeys: unknown): Promise<void> {
      const componentDir = path.join(tempDir, 'components', name);
      await fs.mkdirp(componentDir);
      await fs.writeJson(path.join(componentDir, 'thonnas-package.json'), {
        name: `@thonnas/${name}`,
        version: '1.0.0',
        thonnas: { package_type: 'component' },
      });
      await fs.writeJson(path.join(componentDir, 'thonnas-journeys.json'), journeys);
    }
    const journey = (id: string, features: unknown[], steps?: unknown[]) => ({
      id,
      actor: { type: 'person' },
      scope: 'component',
      steps: steps ?? [{ id: 's1', description: 'x' }],
      use_case_ids: [],
      owned_paths: ['src/**'],
      status: 'draft',
      features,
    });

    it('exits 0 and emits ok:true for a clean project declaring features[] and step.feature', async () => {
      await writeNamedComponent('clean-features', {
        journeys: [journey('cf.one', ['checkout_redesign', { key: 'promo_banner', default_enabled: true }], [
          { id: 'show', description: 'x', feature: 'promo_banner' },
        ])],
      });
      const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
      try {
        await new JourneysValidateCommand({ projectRoot: tempDir, json: true }).execute();
        const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
        expect(payload.ok).toBe(true);
        expect(payload.findings).toEqual([]);
        expect(process.exitCode).not.toBe(1);
      } finally {
        logSpy.mockRestore();
      }
    });

    it('exits 1 and lists feature-default-conflict with both journey ids in --json (AC-14.3, AC-14.4)', async () => {
      await writeNamedComponent('conflict-a', { journeys: [journey('ca.one', [{ key: 'checkout_redesign', default_enabled: true }])] });
      await writeNamedComponent('conflict-b', { journeys: [journey('cb.one', [{ key: 'checkout_redesign', default_enabled: false }])] });
      const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
      try {
        await new JourneysValidateCommand({ projectRoot: tempDir, json: true }).execute();
        const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
        expect(payload.ok).toBe(false);
        const conflict = payload.findings.filter((f: { category: string }) => f.category === 'feature-default-conflict');
        expect(conflict).toHaveLength(1);
        expect(conflict[0].message).toContain('"ca.one"');
        expect(conflict[0].message).toContain('"cb.one"');
        expect(process.exitCode).toBe(1);
      } finally {
        logSpy.mockRestore();
        process.exitCode = 0;
      }
    });

    it('keeps exit 0 with --waive despite a feature conflict', async () => {
      await writeNamedComponent('waive-a', { journeys: [journey('wa.one', [{ key: 'search_v2', default_enabled: true }])] });
      await writeNamedComponent('waive-b', { journeys: [journey('wb.one', [{ key: 'search_v2', default_enabled: false }])] });
      await new JourneysValidateCommand({ projectRoot: tempDir, quiet: true, waive: true }).execute();
      expect(process.exitCode).not.toBe(1);
    });
  });
});

