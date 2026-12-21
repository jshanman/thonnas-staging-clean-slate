/**
 * Project-scope regression guard (FEAT-017 Phase 2, Success Criterion 2): the staged tree for a project
 * must stay byte-identical when the aggregator gains a global scope. The golden file was captured from
 * the aggregator BEFORE the global scope was added. Regenerate only on purpose:
 *   UPDATE_AGGREGATOR_GOLDEN=1 npx jest src/lib/ai-sync/__tests__/rulesync-aggregator-golden.test.ts
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { aggregateRulesyncSources } from '../rulesync-aggregator';

const GOLDEN = path.join(__dirname, 'fixtures', 'aggregator-project-golden.json');

async function write(file: string, content: string): Promise<void> {
  await fs.ensureDir(path.dirname(file));
  await fs.writeFile(file, content);
}

async function buildFixtureProject(root: string): Promise<void> {
  await fs.writeJson(path.join(root, 'thonnas-package.json'), {
    name: 'golden-project',
    version: '1.0.0',
    thonnas: { package_type: 'project' },
  });
  const lib = path.join(root, '.thonnas', 'libs', 'sdk');
  await fs.outputJson(path.join(lib, 'thonnas-package.json'), {
    name: '@thonnas/sdk-thonnas',
    version: '1.2.3',
    thonnas: { package_type: 'lib', key: 'sdk', lib_type: 'sdk' },
  });
  await write(path.join(lib, '.rulesync', 'rules', 'overview.md'), '---\nroot: true\ndescription: Overview\n---\n\n# Overview\n');
  await write(path.join(lib, '.rulesync', 'rules', 'style.md'), '---\ndescription: Style\n---\n\n# Style\n');
  await write(path.join(lib, '.rulesync', 'commands', 'plan.md'), '---\ndescription: Plan\n---\n\nplan body\n');
  await write(path.join(lib, '.rulesync', 'skills', 'helper', 'SKILL.md'), '---\nname: helper\ndescription: Helper\n---\n\nhelper\n');
  await write(path.join(lib, '.rulesync', 'agents', 'planner.md'), '---\nname: planner\ndescription: Planner\n---\n\nplanner\n');
  await fs.outputJson(path.join(lib, '.rulesync', 'mcp.json'), { mcpServers: { demo: { command: 'echo', args: ['hi'] } } });

  const comp = path.join(root, 'components', 'api');
  await fs.outputJson(path.join(comp, 'thonnas-package.json'), {
    name: '@thonnas/api',
    version: '2.0.0',
    thonnas: { package_type: 'component', component_type: 'api', module_path: 'modules' },
  });
  await write(path.join(comp, '.rulesync', 'rules', 'api-rule.md'), '---\ndescription: API\n---\n\n# API rule\n');
  await write(path.join(comp, '.rulesync', 'commands', 'plan.md'), 'component plan\n');
  await write(path.join(comp, 'docs', 'rules', 'strategies', 'api.md'), '# strategy doc\n');

  const mod = path.join(comp, 'modules', 'tm-health');
  await fs.outputJson(path.join(mod, 'thonnas-package.json'), {
    name: '@thonnas/tm-health',
    version: '0.1.0',
    thonnas: { package_type: 'module' },
  });
  await write(path.join(mod, '.rulesync', 'rules', 'module-rule.md'), '---\ndescription: Module\n---\n\n# Module rule\n');

  await write(path.join(root, '.rulesync', 'rules', 'project-rule.md'), '---\ndescription: Project\n---\n\n# Project rule\n');
  await write(path.join(root, '.rulesync', 'commands', 'plan.md'), 'project plan\n');
}

async function snapshotTree(rulesyncRoot: string, projectRoot: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const rootPosix = projectRoot.replace(/\\/g, '/');
  const walk = async (dir: string): Promise<void> => {
    for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      const rel = path.relative(rulesyncRoot, full).replace(/\\/g, '/');
      const raw = (await fs.readFile(full, 'utf8')).replace(/\r\n/g, '\n');
      // registry rules embed absolute project paths; normalize them
      out[rel] = raw.split(rootPosix).join('<ROOT>').split(projectRoot).join('<ROOT>').replace(/<ROOT>[^\s|`]*/g, (m) => m.replace(/\\/g, '/'));
    }
  };
  await walk(rulesyncRoot);
  return out;
}

describe('rulesync aggregator: project-scope golden', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-agg-golden-'));
    await buildFixtureProject(projectRoot);
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  it('stages exactly the same tree as the captured golden', async () => {
    const result = await aggregateRulesyncSources({
      projectRoot,
      tempRoot: path.join(projectRoot, '.thonnas', 'tmp', 'rulesync-golden'),
      quiet: true,
    });
    const tree = await snapshotTree(result.rulesyncRoot, projectRoot);
    const view = {
      sources: result.sources.map((s) => `${s.kind}:${s.name}:${s.rulePrefix ?? ''}`),
      warnings: result.warnings.map((w) => w.split(projectRoot.replace(/\\/g, '/')).join('<ROOT>').split(projectRoot).join('<ROOT>').replace(/\\/g, '/')),
      tree,
    };

    if (process.env.UPDATE_AGGREGATOR_GOLDEN === '1') {
      await fs.ensureDir(path.dirname(GOLDEN));
      await fs.writeJson(GOLDEN, view, { spaces: 2 });
    }
    expect(await fs.readJson(GOLDEN)).toEqual(view);
  });
});

