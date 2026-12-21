/**
 * FEAT-015 Phase 1 integration: `journeys validate` / `journeys impact` with step-level use cases and domains.
 * Real fixture tree + real git repo, no lib mocking (same convention as journeys-validate-command.test.ts).
 */

import { JourneysValidateCommand } from '../../src/commands/journeys/validate';
import { JourneysImpactCommand } from '../../src/commands/journeys/impact';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { getTestEmptyGitTemplateDir } from '../helpers/test-workspace';

jest.setTimeout(60000);

describe('journeys commands with step use cases (FEAT-015)', () => {
  let tempDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    process.exitCode = undefined;
    originalCwd = process.cwd();
    tempDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-journeys-steps-')));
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
    jest.restoreAllMocks();
  });

  function write(rel: string, content: string): void {
    const p = path.join(tempDir, 'components', 'fixture-component', rel);
    fs.mkdirpSync(path.dirname(p));
    fs.writeFileSync(p, content, 'utf8');
  }

  function commit(): void {
    execSync('git add -A', { cwd: tempDir, stdio: 'ignore' });
    execSync('git commit -m init', { cwd: tempDir, stdio: 'ignore' });
  }

  function scaffold(journey: Record<string, unknown>, extra: Record<string, unknown> = {}): void {
    write('thonnas-package.json', JSON.stringify({ name: '@thonnas/fixture-component', version: '1.0.0', thonnas: { package_type: 'component' } }));
    write('thonnas-journeys.json', JSON.stringify({ journeys: [journey], ...extra }));
    write('src/a.ts', '/** @usecase Alpha@1.0.0 */\nexport function a() { return 1; }\n');
  }

  const journey = (over: Record<string, unknown> = {}) => ({
    id: 'fixture.journey',
    actor: { type: 'person' },
    scope: 'component',
    steps: [
      { id: 's1', description: 'one', use_case_ids: ['Alpha'] },
      { id: 's2', description: 'two', use_case_ids: ['Beta'] },
    ],
    use_case_ids: ['Alpha', 'Beta'],
    owned_paths: ['src/**'],
    // draft journeys skip dead/e2e checks so structural checks can be isolated
    status: 'draft',
    ...over,
  });

  async function runValidate(opts: Record<string, unknown> = {}): Promise<{ json: any; exit: number }> {
    const lines: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    await new JourneysValidateCommand({ projectRoot: tempDir, json: true, ...opts }).execute();
    const exit = (process.exitCode as number | undefined) ?? 0;
    jest.restoreAllMocks();
    return { json: JSON.parse(lines[lines.length - 1]), exit };
  }

  it('active journey with an unreferenced step id: exit 1 with a dead-step finding naming journey and step', async () => {
    scaffold(journey({ status: 'active' }));
    // e2e spec so missing-e2e does not mask the assertion
    write('test/e2e/journeys/fixture.journey.e2e.sh', '#!/usr/bin/env bash\nexit 0\n');
    const { json, exit } = await runValidate();
    expect(exit).toBe(1);
    expect(json.ok).toBe(false);
    const dead = json.findings.filter((f: any) => f.category === 'dead-step');
    expect(dead).toHaveLength(1);
    expect(dead[0]).toMatchObject({ journeyId: 'fixture.journey', stepId: 's2' });
    expect(json.findings.some((f: any) => f.category === 'dead-journey')).toBe(false);
  });

  it('after tagging the missing use case the same journey passes with exit 0', async () => {
    scaffold(journey({ status: 'active' }));
    write('test/e2e/journeys/fixture.journey.e2e.sh', '#!/usr/bin/env bash\nexit 0\n');
    write('src/b.ts', '/** @usecase Beta@1.0.0 */\nexport function b() { return 1; }\n');
    const { json, exit } = await runValidate();
    expect(json.ok).toBe(true);
    expect(exit).toBe(0);
    expect(json.warnings).toBeUndefined();
  });

  it('a step id absent from the journey ids is an error under step-use-case-not-in-journey', async () => {
    scaffold(journey({ steps: [{ id: 's1', description: 'one', use_case_ids: ['Zed'] }] }));
    const { json, exit } = await runValidate();
    expect(exit).toBe(1);
    expect(json.findings.map((f: any) => f.category)).toContain('step-use-case-not-in-journey');
  });

  it('--waive keeps exit 0 for step findings', async () => {
    scaffold(journey({ steps: [{ id: 's1', description: 'one', use_case_ids: ['Zed'] }] }));
    const { exit } = await runValidate({ waive: true });
    expect(exit).toBe(0);
  });

  it('warning-only run exits 0 with ok:true and a warnings array', async () => {
    // every step declares ids; journey id "Beta" is used by no step -> warning only (draft journey: no dead checks)
    scaffold(journey({ steps: [{ id: 's1', description: 'one', use_case_ids: ['Alpha'] }] }));
    const { json, exit } = await runValidate();
    expect(exit).toBe(0);
    expect(json.ok).toBe(true);
    expect(json.findings).toEqual([]);
    expect(json.warnings).toHaveLength(1);
    expect(json.warnings[0]).toMatchObject({ category: 'journey-use-case-unused-by-steps', severity: 'warning' });
  });

  it('--quiet with warnings only prints nothing and exits 0', async () => {
    scaffold(journey({ steps: [{ id: 's1', description: 'one', use_case_ids: ['Alpha'] }] }));
    const logged: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(' ')));
    jest.spyOn(console, 'info').mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(' ')));
    await new JourneysValidateCommand({ projectRoot: tempDir, quiet: true }).execute();
    jest.restoreAllMocks();
    expect(logged.join('\n')).not.toContain('journey-use-case-unused');
    expect((process.exitCode as number | undefined) ?? 0).toBe(0);
  });

  it('an invalid use_cases entry (bad slug) invalidates the file with a schema finding and exit 1', async () => {
    scaffold(journey(), { use_cases: { Alpha: { domain: 'Not A Slug' } } });
    const { json, exit } = await runValidate();
    expect(exit).toBe(1);
    expect(json.findings.some((f: any) => f.category === 'schema')).toBe(true);
  });

  it('impact --json reports touched steps and domains from a real diff', async () => {
    scaffold(journey({ status: 'active', owned_paths: ['src/unrelated/**'] }), { use_cases: { Alpha: { domain: 'ecommerce' } } });
    commit();
    write('src/a.ts', '/** @usecase Alpha@1.0.0 */\nexport function a() { return 2; }\n');
    const lines: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    await new JourneysImpactCommand({ projectRoot: tempDir, json: true, includeHooks: 'none' }).execute();
    jest.restoreAllMocks();
    const report = JSON.parse(lines[lines.length - 1]);
    expect(report.directly_touched).toEqual(['fixture.journey']);
    expect(report.touched_steps).toEqual({ 'fixture.journey': ['s1'] });
    expect(report.touched_domains).toEqual(['ecommerce']);
  });
});

