import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { computeJourneysImpact } from '../journeys-impact';

// FEAT-015 AC-2.1..2.3, AC-5.4 (impact part): touched steps and domains
describe('computeJourneysImpact: touched steps and domains', () => {
  let projectRoot: string;

  function git(cmd: string) {
    execSync(`git ${cmd}`, { cwd: projectRoot, stdio: 'ignore' });
  }

  async function writeComponent(journeys: unknown): Promise<void> {
    const dir = path.join(projectRoot, 'components', 'demo');
    await fs.mkdirp(dir);
    await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
      name: '@thonnas/demo',
      version: '1.0.0',
      thonnas: { package_type: 'component' },
    });
    await fs.writeJson(path.join(dir, 'thonnas-journeys.json'), journeys);
  }

  async function writeSource(relPath: string, content: string): Promise<void> {
    const filePath = path.join(projectRoot, 'components', 'demo', relPath);
    await fs.mkdirp(path.dirname(filePath));
    await fs.writeFile(filePath, content, 'utf8');
  }

  const tagged = (name: string, fn: string, value: number): string => `// @usecase ${name}\nexport function ${fn}() { return ${value}; }\n`;

  const stepJourney = (extra: Record<string, unknown> = {}, ownedPaths = ['src/unrelated/**']) => ({
    journeys: [
      {
        id: 'j.steps',
        actor: { type: 'person' },
        scope: 'component',
        steps: [
          { id: 's1', description: 'a', use_case_ids: ['Other'] },
          { id: 's2', description: 'b', use_case_ids: ['uc'] },
          { id: 's3', description: 'c' },
          { id: 's4', description: 'd', use_case_ids: ['uc', 'Other'] },
        ],
        use_case_ids: ['uc', 'Other'],
        owned_paths: ownedPaths,
        status: 'active',
      },
    ],
    ...extra,
  });

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'journeys-impact-steps-'));
    git('init -q');
    execSync('git config user.email t@t.com', { cwd: projectRoot, stdio: 'ignore' });
    execSync('git config user.name t', { cwd: projectRoot, stdio: 'ignore' });
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  it('reports exactly the steps carrying the touched use case, plus its domain', async () => {
    await writeComponent(stepJourney({ use_cases: { uc: { domain: 'ecommerce' } } }));
    await writeSource('src/index.ts', tagged('uc', 'f', 1));
    git('add -A');
    git('commit -q -m init');
    await writeSource('src/index.ts', tagged('uc', 'f', 999));
    const report = await computeJourneysImpact(projectRoot, { includeHooks: 'none' });
    expect(report.directly_touched).toEqual(['j.steps']);
    expect(report.touched_steps).toEqual({ 'j.steps': ['s2', 's4'] });
    expect(report.touched_domains).toEqual(['ecommerce']);
  });

  it('omits touched_steps and touched_domains when nothing new applies (existing JSON shape)', async () => {
    await writeComponent({
      journeys: [
        {
          id: 'j.plain',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: ['src/unrelated/**'],
          status: 'active',
        },
      ],
    });
    await writeSource('src/index.ts', tagged('uc', 'f', 1));
    git('add -A');
    git('commit -q -m init');
    await writeSource('src/index.ts', tagged('uc', 'f', 2));
    const report = await computeJourneysImpact(projectRoot, { includeHooks: 'none' });
    expect(report.directly_touched).toEqual(['j.plain']);
    expect('touched_steps' in report).toBe(false);
    expect('touched_domains' in report).toBe(false);
  });

  it('owned_paths-only detection reports no touched steps, even when steps carry ids', async () => {
    await writeComponent(stepJourney({}, ['src/**']));
    await writeSource('src/untagged.ts', 'export function g() { return 1; }\n');
    git('add -A');
    git('commit -q -m init');
    await writeSource('src/untagged.ts', 'export function g() { return 2; }\n');
    const report = await computeJourneysImpact(projectRoot, { includeHooks: 'none' });
    expect(report.directly_touched).toEqual(['j.steps']);
    expect(report.detected_by['j.steps']).toEqual(['owned_paths']);
    expect('touched_steps' in report).toBe(false);
  });

  it('does not attribute steps of journey B to journey A for a name only B lists on a step', async () => {
    const file = {
      journeys: [
        {
          id: 'j.a',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 'a1', description: 'a', use_case_ids: ['uc'] }],
          use_case_ids: ['uc'],
          owned_paths: ['src/unrelated/**'],
          status: 'active',
        },
        {
          id: 'j.b',
          actor: { type: 'person' },
          scope: 'component',
          // invalid per validation (step id not in journey ids) but must not leak into touched_steps of j.b
          steps: [{ id: 'b1', description: 'b', use_case_ids: ['uc'] }],
          use_case_ids: ['Other'],
          owned_paths: ['src/unrelated/**'],
          status: 'active',
        },
      ],
    };
    await writeComponent(file);
    await writeSource('src/index.ts', tagged('uc', 'f', 1));
    git('add -A');
    git('commit -q -m init');
    await writeSource('src/index.ts', tagged('uc', 'f', 2));
    const report = await computeJourneysImpact(projectRoot, { includeHooks: 'none' });
    expect(report.directly_touched).toEqual(['j.a']);
    expect(report.touched_steps).toEqual({ 'j.a': ['a1'] });
  });

  it('reports steps of a draft journey too (impact does not filter by status)', async () => {
    const file = stepJourney();
    (file.journeys[0] as { status: string }).status = 'draft';
    await writeComponent(file);
    await writeSource('src/index.ts', tagged('uc', 'f', 1));
    git('add -A');
    git('commit -q -m init');
    await writeSource('src/index.ts', tagged('uc', 'f', 2));
    const report = await computeJourneysImpact(projectRoot, { includeHooks: 'none' });
    expect(report.touched_steps).toEqual({ 'j.steps': ['s2', 's4'] });
  });

  it('reports a domain for a touched tagged name even when no journey links it', async () => {
    await writeComponent(stepJourney({ use_cases: { Stray: { domain: 'billing' } } }));
    await writeSource('src/stray.ts', tagged('Stray', 'h', 1));
    git('add -A');
    git('commit -q -m init');
    await writeSource('src/stray.ts', tagged('Stray', 'h', 2));
    const report = await computeJourneysImpact(projectRoot, { includeHooks: 'none' });
    expect(report.touched_domains).toEqual(['billing']);
    expect('touched_steps' in report).toBe(false);
  });
});

