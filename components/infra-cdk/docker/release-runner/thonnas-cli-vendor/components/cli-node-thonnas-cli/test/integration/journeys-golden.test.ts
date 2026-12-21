/**
 * Journeys golden-output tests (FEAT-015 Phase 1, AC-1.2 / AC-2.1)
 *
 * Captured BEFORE any FEAT-015 source change: `journeys validate --json` and
 * `journeys impact --json` on fixtures that use none of the new fields must stay byte-identical.
 * Fixtures are deterministic temp trees; absolute temp paths are normalized to <ROOT>.
 * Regenerate (only deliberately) with UPDATE_GOLDEN=1.
 */

import { JourneysValidateCommand } from '../../src/commands/journeys/validate';
import { JourneysImpactCommand } from '../../src/commands/journeys/impact';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { getTestEmptyGitTemplateDir } from '../helpers/test-workspace';

const GOLDEN_DIR = path.join(__dirname, '..', 'fixtures', 'journeys-golden');

jest.setTimeout(60000);

describe('Journeys golden outputs (no FEAT-015 fields)', () => {
  let tempDir: string;
  let originalCwd: string;

  beforeEach(async () => {
    process.exitCode = undefined;
    originalCwd = process.cwd();
    tempDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-journeys-golden-')));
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

  function normalize(text: string): string {
    const variants = [tempDir, tempDir.replace(/\\/g, '/'), tempDir.replace(/\\/g, '\\\\')];
    let out = text;
    for (const v of variants) out = out.split(v).join('<ROOT>');
    // Windows-style separators inside normalized paths
    return out.replace(/<ROOT>[^"\s]*/g, (m) => m.replace(/\\\\/g, '/').replace(/\\/g, '/'));
  }

  async function captureJson(run: () => Promise<void>): Promise<string> {
    const lines: string[] = [];
    jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    await run();
    const exit = process.exitCode ?? 0;
    jest.restoreAllMocks();
    return normalize(lines.join('\n')) + `\nexit=${exit}\n`;
  }

  function expectGolden(name: string, actual: string): void {
    const file = path.join(GOLDEN_DIR, name);
    if (process.env.UPDATE_GOLDEN === '1') {
      fs.mkdirpSync(GOLDEN_DIR);
      fs.writeFileSync(file, actual, 'utf8');
      return;
    }
    // @intent goldens may be checked out with CRLF on Windows (autocrlf); compare modulo line endings
    expect(actual).toBe(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
  }

  const JOURNEYS = {
    journeys: [
      {
        id: 'fixture.checkout',
        actor: { type: 'person', role: 'buyer' },
        scope: 'component',
        steps: [
          { id: 's1', description: 'add to cart' },
          { id: 's2', description: 'pay' },
        ],
        use_case_ids: ['Cart', 'Payment', 'GhostUseCase'],
        owned_paths: ['src/owned/**'],
        status: 'active',
      },
      {
        id: 'fixture.draft',
        actor: { type: 'schedule' },
        scope: 'component',
        steps: [{ id: 'd1', description: 'nightly' }],
        use_case_ids: ['Nightly'],
        owned_paths: ['src/owned/**'],
        status: 'draft',
      },
    ],
  };

  function writeFixture(): void {
    write(
      'thonnas-package.json',
      JSON.stringify({ name: '@thonnas/fixture-component', version: '1.0.0', thonnas: { package_type: 'component' } }),
    );
    write('thonnas-journeys.json', JSON.stringify(JOURNEYS));
    write('src/cart.ts', '/** @usecase Cart@1.0.0 [11111111-1111-1111-1111-111111111111] @action create */\nexport function addToCart() { return 1; }\n');
    write('src/pay.ts', '/** @usecase Payment@1.0.0 [22222222-2222-2222-2222-222222222222] @action update */\nexport function pay() { return 1; }\n');
    write('src/untagged.ts', 'export function helper() { return 1; }\n');
  }

  it('journeys validate --json is unchanged', async () => {
    writeFixture();
    commit();
    const actual = await captureJson(async () => {
      await new JourneysValidateCommand({ projectRoot: tempDir, json: true }).execute();
    });
    expectGolden('validate.golden.txt', actual);
  });

  it('journeys impact --json is unchanged', async () => {
    writeFixture();
    commit();
    write('src/cart.ts', '/** @usecase Cart@1.0.0 [11111111-1111-1111-1111-111111111111] @action create */\nexport function addToCart() { return 2; }\n');
    write('src/untagged.ts', 'export function helper() { return 2; }\n');
    const actual = await captureJson(async () => {
      await new JourneysImpactCommand({ projectRoot: tempDir, json: true, includeHooks: 'none' }).execute();
    });
    expectGolden('impact.golden.txt', actual);
  });
});

