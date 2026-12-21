import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { handleSetup } from '../handlers';

jest.mock('../../resolution/resolution-engine', () => ({
  resolveProject: jest.fn(() => Promise.resolve({ environments: [], outputDir: '/tmp/out' })),
}));

const writeJson = async (filePath: string, data: unknown) => {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
};

// Host component with a module under module_path; the guide lives only in the module directory
async function project(guideIn: 'module' | 'component') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-setup-module-'));
  const host = path.join(root, 'components', 'web-host');
  await writeJson(path.join(host, 'thonnas-package.json'), {
    name: '@thonnas/web-host',
    version: '0.0.1',
    thonnas: { package_type: 'component', key: 'web-host', component_type: 'web', module_path: 'src/modules' },
  });
  const mod = path.join(host, 'src', 'modules', 'tm-demo');
  const guideDir = guideIn === 'module' ? mod : host;
  await fs.mkdir(path.join(guideDir, 'docs', 'guides'), { recursive: true });
  await fs.writeFile(path.join(guideDir, 'docs', 'guides', 'id.md'), '---\nsummary: Find the id\n---\n# Id\n', 'utf8');
  await writeJson(path.join(mod, 'thonnas-config.json'), {
    imports: [],
    exports: [
      { name: 'DEMO_ID', sourceType: 'user-provided', required: false, default: '', guide: 'docs/guides/id.md' },
    ],
  });
  return { root, host };
}

describe('handleSetup module-owned and optional config entries', () => {
  let root: string | null = null;
  let logSpy: ReturnType<typeof jest.spyOn>;
  const printed = () => logSpy.mock.calls.map((c: unknown[]) => String(c[0])).join('\n');
  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    logSpy.mockRestore();
    if (root) await fs.rm(root, { recursive: true, force: true });
    root = null;
  });

  it('shows the module guide and prompts although the default is empty', async () => {
    const p = await project('module');
    root = p.root;
    const prompt = jest.fn((_m: string) => Promise.resolve('G-ABC12345'));
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(printed()).toContain('Guide: docs/guides/id.md — Find the id');
    const cfg = JSON.parse(await fs.readFile(path.join(root, 'project', 'config.json'), 'utf8'));
    expect(JSON.stringify(cfg)).toContain('G-ABC12345');
  });

  it('shows no hint when the guide exists only in the host component directory', async () => {
    const p = await project('component');
    root = p.root;
    const prompt = jest.fn((_m: string) => Promise.resolve(''));
    await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, prompt });
    expect(printed()).not.toContain('Guide:');
  });

  it('skips an optional empty entry non-interactively without failing', async () => {
    const p = await project('module');
    root = p.root;
    const prompt = jest.fn((_m: string) => Promise.resolve('G-SHOULDNOTBEASKED'));
    const result = await handleSetup({ projectRoot: root, environments: ['development'], skipResolve: true, nonInteractive: true, prompt });
    expect(result.success).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
    const written = await fs.readFile(path.join(root, 'project', 'config.json'), 'utf8').catch(() => '');
    expect(written).not.toContain('DEMO_ID');
  });
});

