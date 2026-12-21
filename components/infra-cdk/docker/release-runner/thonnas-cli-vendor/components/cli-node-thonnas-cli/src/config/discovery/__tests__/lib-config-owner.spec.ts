import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ComponentRegistry } from '../component-registry';
import { loadSecretsMetadata, loadConfigMetadata, getInfraFilePaths, getAllowedConfigDirectories } from '../metadata-loader';
import { ConfigDoctor } from '../../doctor/config-doctor';
import { exitCodeForReport } from '../../doctor/types';

// @intent FEAT-018 phase 6: libs installed under .thonnas/libs that ship thonnas-config/secrets files take part in config discovery and doctor
let root: string;
const w = async (rel: string, text: string) => {
  const f = path.join(root, rel);
  await fs.mkdir(path.dirname(f), { recursive: true });
  await fs.writeFile(f, text);
};

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'lib-owner-'));
  await w('thonnas-package.json', JSON.stringify({ name: '@t/p', version: '0.0.1', thonnas: { package_type: 'project' } }));
  const lib = '.thonnas/libs/dist-lib';
  await w(`${lib}/thonnas-package.json`, JSON.stringify({ name: '@thonnas/dist-lib', version: '0.0.1', thonnas: { package_type: 'lib', key: 'dist-lib' } }));
  await w(
    `${lib}/thonnas-secrets.json`,
    JSON.stringify({
      imports: [],
      exports: [],
      internal: [{ name: 'LIB_TOKEN', sourceType: 'user-provided', required: false, guide: 'docs/guides/token.md', verify: 'scripts/config/verify-token.js' }],
    }),
  );
  await w(`${lib}/docs/guides/token.md`, '# token\nstored by your project\'s active secret manager\n');
  await w(`${lib}/scripts/config/verify-token.js`, "const v = process.env.LIB_TOKEN; if (v === 'good-token') { console.log('token ok'); process.exit(0); } console.log('token rejected'); process.exit(1);\n");
  // a lib without config files must not become a config owner
  await w('.thonnas/libs/plain-lib/thonnas-package.json', JSON.stringify({ name: '@thonnas/plain-lib', version: '0.0.1', thonnas: { package_type: 'lib', key: 'plain-lib' } }));
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('libs as config owners', () => {
  it('registers a lib that ships config files as a config owner, not as a component', async () => {
    const registry = await ComponentRegistry.load(root);
    expect(registry.listConfigOwners().map((e) => e.key)).toEqual(['dist-lib']);
    expect(registry.list()).toEqual([]);
    expect(registry.getByKey('plain-lib')).toEqual([]);
    // lib owners never leak into key/type/package-name lookups
    expect(registry.getByKey('dist-lib')).toEqual([]);
    expect(registry.findByType('lib')).toEqual([]);
    expect(registry.findByPackageName('@thonnas/dist-lib')).toBeUndefined();
  });

  it('loads the lib secrets metadata under the lib key with guide and verify intact', async () => {
    const registry = await ComponentRegistry.load(root);
    const secrets = await loadSecretsMetadata(registry, root);
    expect(secrets.map((s) => s.componentKey)).toEqual(['dist-lib']);
    expect(secrets[0].data.internal?.[0]).toMatchObject({ name: 'LIB_TOKEN', guide: 'docs/guides/token.md' });
    expect(await loadConfigMetadata(registry, root)).toEqual([]);
  });

  it('doctor runs the lib verify script and reports pass, fail and missing', async () => {
    const run = async (value?: string) =>
      new ConfigDoctor({ projectRoot: root, env: 'development', yes: true, nonInteractive: true } as never, {
        resolveSecret: async (e) => (e.name === 'LIB_TOKEN' ? value : undefined),
        resolveConfig: async () => undefined,
      }).run();
    const pass = await run('good-token');
    expect(pass.results.find((r) => r.name === 'LIB_TOKEN')).toMatchObject({ status: 'pass', scope: 'dist-lib' });
    const fail = await run('bad-token');
    expect(fail.results.find((r) => r.name === 'LIB_TOKEN')?.status).toBe('fail');
    expect(exitCodeForReport(fail, false)).toBe(1);
    const missing = await run(undefined);
    expect(missing.results.find((r) => r.name === 'LIB_TOKEN')).toMatchObject({ status: 'missing' });
    expect(JSON.stringify(fail)).not.toContain('bad-token');
  });

  it('does not feed lib directories into infra validation or the env exports map', async () => {
    await w('.thonnas/libs/dist-lib/thonnas-infra.json', '{ not json');
    const registry = await ComponentRegistry.load(root);
    expect(await getInfraFilePaths(registry)).toEqual([]);
    expect(await getAllowedConfigDirectories(registry)).toEqual([]);
  });

  it('a project without libs behaves as before', async () => {
    await fs.rm(path.join(root, '.thonnas'), { recursive: true, force: true });
    const registry = await ComponentRegistry.load(root);
    expect(registry.listConfigOwners()).toEqual([]);
    expect(await loadSecretsMetadata(registry, root)).toEqual([]);
  });
});

