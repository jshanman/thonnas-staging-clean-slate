/**
 * Journeys Impact Command Integration Tests
 *
 * Tests `thonnas journeys impact` end-to-end against a real git repo fixture with a real diff —
 * no lib-class mocking, same convention as journeys-validate-command.test.ts.
 */

import { JourneysImpactCommand } from '../../src/commands/journeys/impact';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { getTestEmptyGitTemplateDir } from '../helpers/test-workspace';

describe('Journeys Impact Command Integration', () => {
  let tempDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    // @intent process.exitCode is global Node state; Jest reuses workers across test files, so
    // a prior file's leftover exitCode can leak in here if not reset explicitly (confirmed by a
    // full-suite run failing a test that passed in isolation — see Phase 1's identical fix in
    // journeys-validate-command.test.ts)
    process.exitCode = undefined;
    originalCwd = process.cwd();
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-journeys-impact-test-'));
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

  function writeFixtureFile(relPath: string, content: string): void {
    const filePath = path.join(tempDir, 'components', 'fixture-component', relPath);
    fs.mkdirpSync(path.dirname(filePath));
    fs.writeFileSync(filePath, content, 'utf8');
  }

  function commit(): void {
    execSync('git add -A', { cwd: tempDir, stdio: 'ignore' });
    execSync('git commit -m init', { cwd: tempDir, stdio: 'ignore' });
  }

  beforeEach(() => {
    writeFixtureFile(
      'thonnas-package.json',
      JSON.stringify({ name: '@thonnas/fixture-component', version: '1.0.0', thonnas: { package_type: 'component' } }),
    );
  });

  it('maps an annotated function change to its journey and exits 0 (AC-8.1, AC-8.2)', async () => {
    writeFixtureFile(
      'thonnas-journeys.json',
      JSON.stringify({
        journeys: [
          {
            id: 'fixture.journey',
            actor: { type: 'person' },
            scope: 'component',
            steps: [{ id: 's1', description: 'x' }],
            use_case_ids: ['uc'],
            owned_paths: ['src/unrelated/**'],
            status: 'active',
          },
        ],
      }),
    );
    writeFixtureFile('src/index.ts', '// @usecase uc\nexport function run() { return 1; }\n');
    commit();
    writeFixtureFile('src/index.ts', '// @usecase uc\nexport function run() { return 999; }\n');

    const command = new JourneysImpactCommand({ projectRoot: tempDir, quiet: true });
    await command.execute();
    expect(process.exitCode).not.toBe(1);
  });

  it('exits nonzero when a changed, unannotated declaration has no owned_paths match (AC-8.4)', async () => {
    writeFixtureFile(
      'thonnas-journeys.json',
      JSON.stringify({
        journeys: [
          {
            id: 'fixture.journey',
            actor: { type: 'person' },
            scope: 'component',
            steps: [{ id: 's1', description: 'x' }],
            use_case_ids: ['uc'],
            owned_paths: ['src/elsewhere/**'],
            status: 'active',
          },
        ],
      }),
    );
    writeFixtureFile('src/unowned.ts', 'export function run() { return 1; }\n');
    commit();
    writeFixtureFile('src/unowned.ts', 'export function run() { return 999; }\n');

    const command = new JourneysImpactCommand({ projectRoot: tempDir, quiet: true });
    await command.execute();
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
  });

  it('exits 0 with --waive even when undeclared changes exist', async () => {
    writeFixtureFile('src/unowned.ts', 'export function run() { return 1; }\n');
    commit();
    writeFixtureFile('src/unowned.ts', 'export function run() { return 999; }\n');

    const command = new JourneysImpactCommand({ projectRoot: tempDir, quiet: true, waive: true });
    await command.execute();
    expect(process.exitCode).not.toBe(1);
  });

  it('emits a single JSON payload with the report shape when --json is passed', async () => {
    writeFixtureFile('src/unowned.ts', 'export function run() { return 1; }\n');
    commit();
    writeFixtureFile('src/unowned.ts', 'export function run() { return 999; }\n');

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const command = new JourneysImpactCommand({ projectRoot: tempDir, json: true });
      await command.execute();
      expect(logSpy).toHaveBeenCalledTimes(1);
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(Array.isArray(payload.directly_touched)).toBe(true);
      expect(Array.isArray(payload.indirectly_touched)).toBe(true);
      expect(Array.isArray(payload.undeclared)).toBe(true);
      expect(payload.undeclared.length).toBeGreaterThan(0);
    } finally {
      logSpy.mockRestore();
      process.exitCode = 0;
    }
  });

  it('scopes to a single component via --component, excluding others', async () => {
    writeFixtureFile(
      'thonnas-journeys.json',
      JSON.stringify({
        journeys: [
          {
            id: 'fixture.journey',
            actor: { type: 'person' },
            scope: 'component',
            steps: [{ id: 's1', description: 'x' }],
            use_case_ids: ['uc'],
            owned_paths: ['src/owned/**'],
            status: 'active',
          },
        ],
      }),
    );
    writeFixtureFile('src/owned/thing.ts', 'export function run() { return 1; }\n');
    commit();
    writeFixtureFile('src/owned/thing.ts', 'export function run() { return 999; }\n');

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const command = new JourneysImpactCommand({
        projectRoot: tempDir,
        json: true,
        component: 'does-not-exist',
      });
      await command.execute();
      const payload = JSON.parse(logSpy.mock.calls[0][0] as string);
      expect(payload.directly_touched).toHaveLength(0);
    } finally {
      logSpy.mockRestore();
      process.exitCode = 0;
    }
  });
});

