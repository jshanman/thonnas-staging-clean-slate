/**
 * Golden of today's `thonnas ai sync` project output (FEAT-017 Phase 4, Success Criterion 2 / AC-3.3).
 * Captured BEFORE `ai sync` gained the global pass; with no global libs the built CLI must keep producing exactly this.
 * Regenerate only on purpose:  UPDATE_AI_SYNC_GOLDEN=1 npx jest test/integration/ai-sync-global-golden.test.ts
 */
import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';

const CLI_ROOT = path.resolve(__dirname, '../..');
const DIST_BIN = path.join(CLI_ROOT, 'dist', 'bin', 'thonnas.js');
const GOLDEN = path.join(__dirname, 'fixtures', 'ai-sync-project-golden.json');
const describeIfDist = fs.existsSync(DIST_BIN) ? describe : describe.skip;

async function write(file: string, content: string): Promise<void> {
  await fs.outputFile(file, content);
}

// @intent A small project with a lib, a component and project overrides, no global libs anywhere
async function buildProject(root: string): Promise<void> {
  await fs.outputJson(path.join(root, 'thonnas-package.json'), { name: 'golden-project', version: '1.0.0', thonnas: { package_type: 'project' } });
  const lib = path.join(root, '.thonnas', 'libs', 'sdk');
  await fs.outputJson(path.join(lib, 'thonnas-package.json'), { name: '@thonnas/sdk-thonnas', version: '1.2.3', thonnas: { package_type: 'lib', key: 'sdk', lib_type: 'sdk' } });
  await write(path.join(lib, '.rulesync', 'rules', 'style.md'), '---\ndescription: Style\n---\n\n# Style\n');
  await write(path.join(lib, '.rulesync', 'commands', 'plan.md'), '---\ndescription: Plan\n---\n\nplan\n');
  await write(path.join(lib, '.rulesync', 'skills', 'helper', 'SKILL.md'), '---\nname: helper\ndescription: Helper\n---\n\nhelper\n');
  await write(path.join(lib, '.rulesync', 'agents', 'planner.md'), '---\nname: planner\ndescription: Planner\n---\n\nplanner\n');
  const comp = path.join(root, 'components', 'api');
  await fs.outputJson(path.join(comp, 'thonnas-package.json'), { name: '@thonnas/api', version: '2.0.0', thonnas: { package_type: 'component', component_type: 'api' } });
  await write(path.join(comp, '.rulesync', 'rules', 'api-rule.md'), '---\ndescription: API\n---\n\n# API rule\n');
  await write(path.join(root, '.rulesync', 'commands', 'project-cmd.md'), '---\ndescription: Project command\n---\n\nproject\n');
}

// @intent Replace everything that differs between runs and machines: root paths, timestamps, line endings
function normalize(text: string, root: string): string {
  const variants = [root, root.replace(/\\/g, '/'), root.toLowerCase(), root.replace(/\\/g, '/').toLowerCase()];
  let out = text.replace(/\r\n/g, '\n');
  for (const v of [...new Set(variants)].sort((a, b) => b.length - a.length)) out = out.split(v).join('<ROOT>');
  return out
    .replace(/^Generated: .*$/m, 'Generated: <time>')
    .replace(/<ROOT>[^\s|`"]*/g, (m) => m.replace(/\\/g, '/'))
    .replace(/\\\\/g, '/');
}

// @intent Normalize every string inside a parsed JSON value (JSON.stringify would double the Windows backslashes)
function normalizeDeep(value: unknown, root: string): unknown {
  if (typeof value === 'string') return normalize(value, root);
  if (Array.isArray(value)) return value.map((item) => normalizeDeep(item, root));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, normalizeDeep(v, root)]));
  }
  return value;
}

// @intent The global pass added `passes`, `global` and `errors` to the JSON; every field that existed before must stay identical
function withoutAdditiveFields(json: Record<string, unknown>): Record<string, unknown> {
  const { passes: _passes, global: _global, errors: _errors, ...existing } = json;
  return existing;
}

async function walk(dir: string, rel = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of (await fs.readdir(path.join(dir, rel), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const next = path.posix.join(rel, entry.name);
    if (entry.name === '.thonnas' || entry.name === 'node_modules') continue;
    if (entry.isDirectory()) out.push(...(await walk(dir, next)));
    else out.push(next);
  }
  return out;
}

describeIfDist('Integration: ai sync project output golden (no global libs)', () => {
  let tmp: string;
  let project: string;
  let globalHome: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-ai-sync-golden-'));
    project = path.join(tmp, 'project');
    globalHome = path.join(tmp, 'home');
    await buildProject(project);
  });

  afterEach(async () => {
    await fs.remove(tmp);
  });

  const run = (args: string[]) =>
    spawnSync('node', [DIST_BIN, ...args], {
      cwd: project,
      encoding: 'utf8',
      env: { ...process.env, THONNAS_GLOBAL_HOME: globalHome, THONNAS_SKIP_UPDATE_NOTIFIER: 'true' },
    });

  it('keeps producing exactly the captured JSON, text and generated files', async () => {
    const json = run(['--json', 'ai', 'sync']);
    expect(json.status).toBe(0);
    const parsed = JSON.parse(json.stdout.trim().split('\n').pop() as string);

    const files: Record<string, string> = {};
    for (const rel of await walk(project)) {
      if (rel.startsWith('.rulesync/') || rel.startsWith('components/') || rel === 'thonnas-package.json') continue;
      const content = normalize(await fs.readFile(path.join(project, rel), 'utf8'), project);
      files[rel] = crypto.createHash('sha256').update(content).digest('hex');
    }

    const text = run(['ai', 'sync']);
    expect(text.status).toBe(0);

    const view = {
      json: normalizeDeep(withoutAdditiveFields(parsed), project),
      text: normalize(text.stdout, project).split('\n').map((l) => l.trimEnd()).filter(Boolean),
      files,
    };

    if (process.env.UPDATE_AI_SYNC_GOLDEN === '1') {
      await fs.outputJson(GOLDEN, view, { spaces: 2 });
    }
    expect(await fs.readJson(GOLDEN)).toEqual(view);
    expect(parsed.passes).toEqual({
      project: { status: 'ok' },
      global: { status: 'skipped', reason: 'no machine-wide libs installed and no earlier global sync to clean up' },
    });
    // with no global libs the global root is never touched (AC-3.3)
    expect(await fs.pathExists(globalHome)).toBe(false);
  }, 60000);
});

