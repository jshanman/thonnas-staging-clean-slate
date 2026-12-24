import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveProject } from '../resolution-engine';
import { readResolvedDeploySlug } from '../resolved-deploy-slug';
import { SecretProviderRegistry } from '../secret-provider-registry';
import { createMemoryAdapter } from '../keychain/adapter-memory';
import { createSecretProject } from '../../cli/__tests__/secret-fixture';

// @intent config resolve records which deploy slug the env files it wrote belong to, so db-migrate can tell
describe('resolve records the deploy slug of the env files', () => {
  const roots: string[] = [];
  const savedSlug = process.env.THONNAS_DEPLOY_SLUG;
  beforeEach(() => {
    delete process.env.THONNAS_DEPLOY_SLUG;
  });
  afterEach(async () => {
    if (savedSlug === undefined) delete process.env.THONNAS_DEPLOY_SLUG;
    else process.env.THONNAS_DEPLOY_SLUG = savedSlug;
    for (const r of roots.splice(0)) await fs.rm(r, { recursive: true, force: true });
  });

  async function setup() {
    const root = await createSecretProject();
    roots.push(root);
    const registry = await SecretProviderRegistry.create(root, { keychainAdapter: createMemoryAdapter(), env: {}, warn: () => undefined });
    return { root, registry };
  }
  const opts = (root: string, registry: SecretProviderRegistry, extra: object = {}) => ({
    rootDir: root,
    environments: ['development'],
    outputDir: path.join(root, 'project', 'generated', 'config'),
    skipInfraDerivations: true,
    secretRegistry: registry,
    ...extra,
  });

  it('records the flag slug, then clears it on a resolve without one', async () => {
    const { root, registry } = await setup();
    await resolveProject(opts(root, registry, { deploySlug: 'feat1' }));
    expect(await readResolvedDeploySlug(root, 'development')).toBe('feat1');
    await resolveProject(opts(root, registry));
    expect(await readResolvedDeploySlug(root, 'development')).toBeUndefined();
  });

  it('records the slug taken from THONNAS_DEPLOY_SLUG', async () => {
    const { root, registry } = await setup();
    process.env.THONNAS_DEPLOY_SLUG = 'from-env';
    await resolveProject(opts(root, registry));
    expect(await readResolvedDeploySlug(root, 'development')).toBe('from-env');
  });

  it('records nothing when it writes no files', async () => {
    const { root, registry } = await setup();
    await resolveProject(opts(root, registry, { deploySlug: 'feat1', writeFiles: false }));
    expect(await readResolvedDeploySlug(root, 'development')).toBeUndefined();
    await resolveProject(opts(root, registry, { deploySlug: 'feat1', dryRun: true }));
    expect(await readResolvedDeploySlug(root, 'development')).toBeUndefined();
  });
});

