/**
 * db-migrate reuses the checkout's local instance without registering one (FEAT-016)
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

describe('DbMigrateCommandRunner local instance', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-dbmigrate-'));
    await fs.writeJson(path.join(root, 'thonnas-package.json'), {
      name: 'demo',
      version: '1.0.0',
      thonnas: { package_type: 'project' },
    });
    mockHandler.mockClear();
    mockedBuild.mockReset();
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  it('asks for the instance in read mode and forwards it to the handler', async () => {
    mockedBuild.mockResolvedValue({
      THONNAS_PROJECT_ROOT: root,
      THONNAS_CLI_VERSION: '1.0.0',
      THONNAS_PROJECT_NAME: 'demo',
      THONNAS_INSTANCE: 'demo-abc123',
      THONNAS_INSTANCE_PRIMARY: 'false',
    });
    await new DbMigrateCommandRunner({ quiet: true }, root).run({});
    expect(mockedBuild).toHaveBeenCalledWith(root, expect.objectContaining({ instance: 'read' }));
    expect(mockHandler.mock.calls[0][0].thonnasChildEnv).toMatchObject({
      THONNAS_INSTANCE: 'demo-abc123',
      THONNAS_INSTANCE_PRIMARY: 'false',
      THONNAS_PROJECT_NAME: 'demo',
    });
  });

  it('forwards allocated host ports so migrations reach the stack on its moved ports', async () => {
    mockedBuild.mockResolvedValue({
      THONNAS_PROJECT_ROOT: root,
      THONNAS_CLI_VERSION: '1.0.0',
      THONNAS_INSTANCE: 'demo-abc123',
      THONNAS_INSTANCE_PRIMARY: 'false',
      DB_HOST_PORT: '5532',
    });
    await new DbMigrateCommandRunner({ quiet: true }, root).run({});
    expect(mockHandler.mock.calls[0][0].thonnasChildEnv).toMatchObject({ DB_HOST_PORT: '5532' });
  });

  it('adds no instance variables when the checkout is not registered', async () => {
    mockedBuild.mockResolvedValue({ THONNAS_PROJECT_ROOT: root, THONNAS_CLI_VERSION: '1.0.0' });
    await new DbMigrateCommandRunner({ quiet: true }, root).run({});
    expect(mockHandler.mock.calls[0][0].thonnasChildEnv).not.toHaveProperty('THONNAS_INSTANCE');
  });
});

