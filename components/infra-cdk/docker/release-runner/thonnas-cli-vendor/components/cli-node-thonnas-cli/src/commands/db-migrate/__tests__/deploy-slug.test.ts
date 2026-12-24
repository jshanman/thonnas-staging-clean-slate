/**
 * db-migrate and the deploy slug: the env files hold one deployment's values, so a named slug must match the resolved one
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { DbMigrateCommandRunner } from '../db-migrate-command';
import { buildThonnasScriptChildEnv } from '../../../lib/thonnas-script-env';
import { OutputFormatter } from '../../../lib/output-formatter';
import {
  checkResolvedDeploySlug,
  readResolvedDeploySlug,
  recordResolvedDeploySlug,
  resolvedDeploySlugPath,
} from '../../../config/resolution/resolved-deploy-slug';

const mockHandler = jest.fn().mockResolvedValue({ success: true, message: '' });

jest.mock('../../../lib/logger');
jest.mock('../../../lib/dbmigrate-handler-registry', () => ({
  DbMigrateHandlerRegistry: jest.fn().mockImplementation(() => ({ getHandler: async () => mockHandler })),
}));
jest.mock('../../../lib/thonnas-script-env', () => ({
  buildThonnasScriptChildEnv: jest.fn(),
}));

const mockedBuild = buildThonnasScriptChildEnv as unknown as jest.Mock;

describe('db-migrate with a deploy slug', () => {
  let root: string;
  let warning: jest.SpyInstance;
  const savedSlug = process.env.THONNAS_DEPLOY_SLUG;
  const savedEnv = process.env.THONNAS_ENV;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-dbmigrate-slug-'));
    await fs.writeJson(path.join(root, 'thonnas-package.json'), { name: 'demo', version: '1.0.0', thonnas: { package_type: 'project' } });
    delete process.env.THONNAS_DEPLOY_SLUG;
    delete process.env.THONNAS_ENV;
    mockHandler.mockClear();
    mockedBuild.mockReset();
    mockedBuild.mockResolvedValue({ THONNAS_PROJECT_ROOT: root, THONNAS_CLI_VERSION: '1.0.0' });
    warning = jest.spyOn(OutputFormatter, 'warning').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    if (savedSlug === undefined) delete process.env.THONNAS_DEPLOY_SLUG;
    else process.env.THONNAS_DEPLOY_SLUG = savedSlug;
    if (savedEnv === undefined) delete process.env.THONNAS_ENV;
    else process.env.THONNAS_ENV = savedEnv;
    warning.mockRestore();
    await fs.remove(root);
  });

  const run = (options: Record<string, unknown>) => new DbMigrateCommandRunner({ quiet: true }, root).run(options);

  it('runs and passes the slug on when the env files were resolved for it', async () => {
    await recordResolvedDeploySlug(root, 'beta', 'feat1');
    await run({ environments: ['beta'], deploySlug: 'feat1' });
    expect(mockHandler).toHaveBeenCalledTimes(1);
    expect(mockHandler.mock.calls[0][0].thonnasChildEnv.THONNAS_DEPLOY_SLUG).toBe('feat1');
    expect(warning).not.toHaveBeenCalled();
  });

  it('reads the slug from THONNAS_DEPLOY_SLUG for an omitted or bare flag', async () => {
    await recordResolvedDeploySlug(root, 'beta', 'from-env');
    process.env.THONNAS_DEPLOY_SLUG = 'from-env';
    await run({ environments: ['beta'] });
    await run({ environments: ['beta'], deploySlug: true });
    expect(mockHandler.mock.calls.map((call) => call[0].thonnasChildEnv.THONNAS_DEPLOY_SLUG)).toEqual(['from-env', 'from-env']);
  });

  it('refuses a slug the env files were not resolved for, before the handler runs', async () => {
    await recordResolvedDeploySlug(root, 'beta', 'other');
    await expect(run({ environments: ['beta'], deploySlug: 'feat1' })).rejects.toThrow(
      /last resolved for deploy slug "other", not for deploy slug "feat1".*config resolve --env beta --deploy-slug feat1/,
    );
    expect(mockHandler).not.toHaveBeenCalled();
  });

  it('refuses a slug when the env files were resolved without one', async () => {
    await expect(run({ environments: ['beta'], deploySlug: 'feat1' })).rejects.toThrow(/last resolved for the unslugged deployment/);
    expect(mockHandler).not.toHaveBeenCalled();
  });

  it('checks every named environment', async () => {
    await recordResolvedDeploySlug(root, 'beta', 'feat1');
    await expect(run({ environments: ['beta', 'staging'], deploySlug: 'feat1' })).rejects.toThrow(/The staging config files/);
    expect(mockHandler).not.toHaveBeenCalled();
  });

  it('with no slug named, runs and says which slugged deployment the files belong to', async () => {
    await recordResolvedDeploySlug(root, 'beta', 'feat1');
    await run({ environments: ['beta'] });
    expect(mockHandler).toHaveBeenCalledTimes(1);
    expect(mockHandler.mock.calls[0][0].thonnasChildEnv.THONNAS_DEPLOY_SLUG).toBeUndefined();
    expect(warning).toHaveBeenCalledWith(expect.stringMatching(/last resolved for deploy slug "feat1"/));
  });

  it('is unchanged without a slug anywhere: no warning, no slug variable', async () => {
    await run({ environments: ['beta'] });
    await run({ environments: ['beta'], deploySlug: '---' });
    expect(mockHandler).toHaveBeenCalledTimes(2);
    expect(mockHandler.mock.calls[0][0].thonnasChildEnv.THONNAS_DEPLOY_SLUG).toBeUndefined();
    expect(warning).not.toHaveBeenCalled();
  });

  it('rejects an invalid slug', async () => {
    await expect(run({ environments: ['beta'], deploySlug: 'Bad_Slug' })).rejects.toThrow(/Invalid deploy slug/);
    expect(mockHandler).not.toHaveBeenCalled();
  });

  it('does not check the slug for generate, which targets no environment', async () => {
    await run({ deploySlug: 'feat1', generate: { component: 'api', db: 'dbt-postgres' } });
    expect(mockHandler).toHaveBeenCalledTimes(1);
  });
});

describe('resolved deploy slug marker', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-slug-marker-'));
  });
  afterEach(async () => {
    await fs.remove(root);
  });

  it('records a slug per env and removes the record when resolved without one', async () => {
    expect(await readResolvedDeploySlug(root, 'beta')).toBeUndefined();
    await recordResolvedDeploySlug(root, 'beta', 'feat1');
    expect(await readResolvedDeploySlug(root, 'beta')).toBe('feat1');
    expect(await readResolvedDeploySlug(root, 'staging')).toBeUndefined();
    expect(resolvedDeploySlugPath(root, 'beta')).toBe(path.join(root, 'project', 'generated', 'config', 'deploy-slug.beta'));
    await recordResolvedDeploySlug(root, 'beta', undefined);
    expect(await fs.pathExists(resolvedDeploySlugPath(root, 'beta'))).toBe(false);
  });

  it('holds no values, only the env, the slug and a time', async () => {
    await recordResolvedDeploySlug(root, 'beta', 'feat1');
    const marker = await fs.readJson(resolvedDeploySlugPath(root, 'beta'));
    expect(Object.keys(marker).sort()).toEqual(['deploySlug', 'env', 'writtenAt']);
  });

  it('reads an unreadable marker as no slug', async () => {
    await fs.outputFile(resolvedDeploySlugPath(root, 'beta'), 'not json');
    expect(await readResolvedDeploySlug(root, 'beta')).toBeUndefined();
    await expect(checkResolvedDeploySlug(root, 'beta', 'feat1')).rejects.toThrow(/unslugged deployment/);
  });
});

