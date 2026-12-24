import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { computeJourneysImpact, isDocumentationFile } from '../journeys-impact';

describe('computeJourneysImpact', () => {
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

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'journeys-impact-'));
    git('init -q');
    execSync('git config user.email t@t.com', { cwd: projectRoot, stdio: 'ignore' });
    execSync('git config user.name t', { cwd: projectRoot, stdio: 'ignore' });
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  it('maps an annotated declaration change to its journey (AC-8.2)', async () => {
    await writeComponent({
      journeys: [
        {
          id: 'j.annotated',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: ['src/unrelated/**'],
          status: 'active',
        },
      ],
    });
    await writeSource('src/index.ts', '// @usecase uc\nexport function f() { return 1; }\n');
    git('add -A');
    git('commit -q -m init');
    await writeSource('src/index.ts', '// @usecase uc\nexport function f() { return 999; }\n');

    const report = await computeJourneysImpact(projectRoot);
    expect(report.directly_touched).toEqual(['j.annotated']);
    expect(report.detected_by['j.annotated']).toContain('ast-annotation');
    expect(report.undeclared).toHaveLength(0);
  });

  it('falls back to owned_paths when a changed declaration has no annotation (AC-8.3)', async () => {
    await writeComponent({
      journeys: [
        {
          id: 'j.owned',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: ['src/owned/**'],
          status: 'active',
        },
      ],
    });
    await writeSource('src/owned/thing.ts', 'export function f() { return 1; }\n');
    git('add -A');
    git('commit -q -m init');
    await writeSource('src/owned/thing.ts', 'export function f() { return 999; }\n');

    const report = await computeJourneysImpact(projectRoot);
    expect(report.directly_touched).toEqual(['j.owned']);
    expect(report.detected_by['j.owned']).toEqual(['owned_paths']);
    expect(report.undeclared).toHaveLength(0);
  });

  it('reports undeclared for a touched declaration with no annotation and no owned_paths match (AC-8.4)', async () => {
    await writeComponent({
      journeys: [
        {
          id: 'j.elsewhere',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: ['src/elsewhere/**'],
          status: 'active',
        },
      ],
    });
    await writeSource('src/unowned.ts', 'export function f() { return 1; }\n');
    git('add -A');
    git('commit -q -m init');
    await writeSource('src/unowned.ts', 'export function f() { return 999; }\n');

    const report = await computeJourneysImpact(projectRoot);
    expect(report.directly_touched).toHaveLength(0);
    expect(report.undeclared.length).toBeGreaterThan(0);
    expect(report.undeclared[0]).toContain('unowned.ts');
  });

  it('resolves indirectly_touched via impacts/downstream_of edges (AC-8.4)', async () => {
    await writeComponent({
      journeys: [
        {
          id: 'j.direct',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: ['src/direct/**'],
          impacts: ['j.related'],
          status: 'active',
        },
        {
          id: 'j.related',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc2'],
          owned_paths: ['src/related/**'],
          status: 'active',
        },
      ],
    });
    await writeSource('src/direct/thing.ts', 'export function f() { return 1; }\n');
    git('add -A');
    git('commit -q -m init');
    await writeSource('src/direct/thing.ts', 'export function f() { return 999; }\n');

    const report = await computeJourneysImpact(projectRoot);
    expect(report.directly_touched).toEqual(['j.direct']);
    expect(report.indirectly_touched).toEqual(['j.related']);
  });

  it('does not false-positive on a prose comment mentioning @usecase that is not a real annotation', async () => {
    await writeComponent({
      journeys: [
        {
          id: 'j.real',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: ['src/owned/**'],
          status: 'active',
        },
      ],
    });
    await writeSource(
      'src/prose.ts',
      '// This file documents the @usecase convention by example.\nexport function docsExample() { return 1; }\n',
    );
    git('add -A');
    git('commit -q -m init');
    await writeSource(
      'src/prose.ts',
      '// This file documents the @usecase convention by example.\nexport function docsExample() { return 999; }\n',
    );

    const report = await computeJourneysImpact(projectRoot);
    // @intent j.real's owned_paths doesn't cover src/prose.ts, so this must be undeclared,
    // never silently attributed to j.real or any nonexistent journey id scraped from the prose
    expect(report.directly_touched).toHaveLength(0);
    expect(report.undeclared.length).toBeGreaterThan(0);
  });

  it('fans out a single declaration with multiple @usecase tags to each matching journey (AC-17.2)', async () => {
    await writeComponent({
      journeys: [
        {
          id: 'j.first',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['FirstUseCase'],
          owned_paths: ['src/unrelated-first/**'],
          status: 'active',
        },
        {
          id: 'j.second',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['SecondUseCase'],
          owned_paths: ['src/unrelated-second/**'],
          status: 'active',
        },
      ],
    });
    await writeSource(
      'src/shared.ts',
      '/** @usecase FirstUseCase @usecase SecondUseCase */\nexport function f() { return 1; }\n',
    );
    git('add -A');
    git('commit -q -m init');
    await writeSource(
      'src/shared.ts',
      '/** @usecase FirstUseCase @usecase SecondUseCase */\nexport function f() { return 999; }\n',
    );

    const report = await computeJourneysImpact(projectRoot);
    expect(report.directly_touched.sort()).toEqual(['j.first', 'j.second']);
    expect(report.detected_by['j.first']).toContain('ast-annotation');
    expect(report.detected_by['j.second']).toContain('ast-annotation');
    expect(report.undeclared).toHaveLength(0);
  });

  describe('documentation files (L-9)', () => {
    async function writeJourneyElsewhere(): Promise<void> {
      await writeComponent({
        journeys: [
          {
            id: 'j.elsewhere',
            actor: { type: 'person' },
            scope: 'component',
            steps: [{ id: 's1', description: 'x' }],
            use_case_ids: ['uc'],
            owned_paths: ['src/elsewhere/**'],
            status: 'active',
          },
        ],
      });
    }

    async function writeRoot(relPath: string, content: string): Promise<void> {
      const filePath = path.join(projectRoot, relPath);
      await fs.mkdirp(path.dirname(filePath));
      await fs.writeFile(filePath, content, 'utf8');
    }

    it('reports no undeclared entries for a documentation-only diff', async () => {
      await writeJourneyElsewhere();
      await writeRoot('project/features/FEAT-1/sessions/s/feature.design.md', 'one\n');
      await writeRoot('README.md', 'one\n');
      git('add -A');
      git('commit -q -m init');
      await writeRoot('project/features/FEAT-1/sessions/s/feature.design.md', 'two\n');
      await writeRoot('README.md', 'two\n');

      const report = await computeJourneysImpact(projectRoot);
      expect(report.undeclared).toHaveLength(0);
    });

    it('reports only the uncovered code file when a doc and a .ts change together', async () => {
      await writeJourneyElsewhere();
      await writeRoot('docs/guide.md', 'one\n');
      await writeSource('src/unowned.ts', 'export function f() { return 1; }\n');
      git('add -A');
      git('commit -q -m init');
      await writeRoot('docs/guide.md', 'two\n');
      await writeSource('src/unowned.ts', 'export function f() { return 999; }\n');

      const report = await computeJourneysImpact(projectRoot);
      expect(report.undeclared).toHaveLength(1);
      expect(report.undeclared[0]).toContain('unowned.ts');
    });

    it('keeps a documentation file that matches owned_paths as a direct hit', async () => {
      await writeComponent({
        journeys: [
          {
            id: 'j.docs',
            actor: { type: 'person' },
            scope: 'component',
            steps: [{ id: 's1', description: 'x' }],
            use_case_ids: ['uc'],
            owned_paths: ['README.md'],
            status: 'active',
          },
        ],
      });
      await writeSource('README.md', 'one\n');
      git('add -A');
      git('commit -q -m init');
      await writeSource('README.md', 'two\n');

      const report = await computeJourneysImpact(projectRoot);
      expect(report.directly_touched).toEqual(['j.docs']);
      expect(report.undeclared).toHaveLength(0);
    });

    it('still reports uncovered code that has no AST grammar (.dart, .go) and project scripts', async () => {
      await writeJourneyElsewhere();
      await writeRoot('lib/main.dart', 'void main() {}\n');
      await writeRoot('svc/main.go', 'package main\n');
      await writeRoot('project/scripts/run.sh', 'echo one\n');
      git('add -A');
      git('commit -q -m init');
      await writeRoot('lib/main.dart', 'void main() { print(1); }\n');
      await writeRoot('svc/main.go', 'package main\nfunc main() {}\n');
      await writeRoot('project/scripts/run.sh', 'echo two\n');

      const report = await computeJourneysImpact(projectRoot);
      const joined = report.undeclared.join('\n');
      expect(joined).toContain('main.dart');
      expect(joined).toContain('main.go');
      expect(joined).toContain('run.sh');
    });
  });

  describe('isDocumentationFile', () => {
    const root = path.resolve('/proj');
    it.each([
      ['README.md', true],
      ['notes.MDX', true],
      ['a/b/guide.txt', false],
      ['requirements.txt', false],
      ['CMakeLists.txt', false],
      ['a/b/spec.rst', true],
      ['project/features/F/x.json', true],
      ['project/docs/y.yaml', true],
      ['project/scripts/run.sh', false],
      ['project/tests/e2e/j.e2e.sh', false],
      ['src/index.ts', false],
      ['lib/main.dart', false],
      ['project\\features\\F\\x.json', true],
    ])('%s -> %s', (rel, expected) => {
      expect(isDocumentationFile(rel, root)).toBe(expected);
    });

    it('judges absolute paths relative to the project root', () => {
      expect(isDocumentationFile(path.join(root, 'project', 'features', 'F', 'x.json'), root)).toBe(true);
      expect(isDocumentationFile(path.join(root, 'project', 'scripts', 'x.sh'), root)).toBe(false);
    });
  });

  it('scopes journey lookup with --component (AC-8.2 + scoping)', async () => {
    await writeComponent({
      journeys: [
        {
          id: 'j.owned',
          actor: { type: 'person' },
          scope: 'component',
          steps: [{ id: 's1', description: 'x' }],
          use_case_ids: ['uc'],
          owned_paths: ['src/owned/**'],
          status: 'active',
        },
      ],
    });
    await writeSource('src/owned/thing.ts', 'export function f() { return 1; }\n');
    git('add -A');
    git('commit -q -m init');
    await writeSource('src/owned/thing.ts', 'export function f() { return 999; }\n');

    const scopedAway = await computeJourneysImpact(projectRoot, { componentKey: 'does-not-exist' });
    expect(scopedAway.directly_touched).toHaveLength(0);

    const scopedIn = await computeJourneysImpact(projectRoot, { componentKey: 'demo' });
    expect(scopedIn.directly_touched).toEqual(['j.owned']);
  });
});

