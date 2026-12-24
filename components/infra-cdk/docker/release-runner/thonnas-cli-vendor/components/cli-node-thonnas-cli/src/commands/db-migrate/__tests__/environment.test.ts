/**
 * db-migrate hands the handler the environment it works out (THONNAS_ENV), not the handler's "development" default
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { DbMigrateCommandRunner } from '../db-migrate-command';
import { buildThonnasScriptChildEnv } from '../../../lib/thonnas-script-env';

const mockHandler = jest.fn().mockResolvedValue({ success: true, message: '' });

jest.mock('../../../lib/logger');
jest.mock('../../../lib/dbmigrate-handler-registry', () => ({
  DbMigrateHandlerRegistry: jest.fn().mockImplementation(() => ({ getHandler: async () => mockHandler })),
}));
jest.mock('../../../lib/thonnas-script-env', () => ({
  buildThonnasScriptChildEnv: jest.fn(),
}));

const mockedBuild = buildThonnasScriptChildEnv as unknown as jest.Mock;

describe('DbMigrateCommandRunner environment', () => {
  let root: string;
  const saved = process.env.THONNAS_ENV;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-dbmigrate-env-'));
    await fs.writeJson(path.join(root, 'thonnas-package.json'), { name: 'demo', version: '1.0.0', thonnas: { package_type: 'project' } });
    mockHandler.mockClear();
    mockedBuild.mockReset();
    mockedBuild.mockResolvedValue({ THONNAS_PROJECT_ROOT: root, THONNAS_CLI_VERSION: '1.0.0' });
  });

  afterEach(async () => {
    if (saved === undefined) delete process.env.THONNAS_ENV;
    else process.env.THONNAS_ENV = saved;
    await fs.remove(root);
  });

  it('uses THONNAS_ENV when no environment is given', async () => {
    process.env.THONNAS_ENV = 'beta';
    await new DbMigrateCommandRunner({ quiet: true }, root).run({});
    expect(mockHandler.mock.calls[0][0].environments).toEqual(['beta']);
  });

  it('keeps an explicit environment list', async () => {
    process.env.THONNAS_ENV = 'beta';
    await new DbMigrateCommandRunner({ quiet: true }, root).run({ environments: ['staging'] });
    expect(mockHandler.mock.calls[0][0].environments).toEqual(['staging']);
  });

  it('falls back to development when nothing is set', async () => {
    delete process.env.THONNAS_ENV;
    await new DbMigrateCommandRunner({ quiet: true }, root).run({});
    expect(mockHandler.mock.calls[0][0].environments).toEqual(['development']);
  });
});

