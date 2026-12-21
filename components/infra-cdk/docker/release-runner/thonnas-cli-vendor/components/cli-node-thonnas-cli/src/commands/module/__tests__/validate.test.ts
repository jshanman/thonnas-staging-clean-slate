/**
 * ModuleValidateCommand unit tests (AC-4.x)
 */

import { ModuleValidateCommand } from '../validate';
import { GlobalOptions } from '../../../lib/types';

jest.mock('fs-extra', () => {
  const actual = jest.requireActual<typeof import('fs-extra')>('fs-extra');
  return {
    ...actual,
    pathExists: jest.fn().mockResolvedValue(false),
    readFile: jest.fn().mockResolvedValue(''),
  };
});
jest.mock('../../../lib/discovery');
jest.mock('../../../lib/output-formatter');
jest.mock('../../../lib/logger');

import * as fs from 'fs-extra';
import type { ModuleRelevantDiscoveryResult } from '../../../lib/discovery';
import { discoverModuleRelevantFiles } from '../../../lib/discovery';
import { OutputFormatter } from '../../../lib/output-formatter';

const mockedDiscover = discoverModuleRelevantFiles as jest.MockedFunction<
  typeof discoverModuleRelevantFiles
>;
const mockedFs = fs as jest.Mocked<typeof fs>;
const mockedOutput = OutputFormatter as jest.Mocked<typeof OutputFormatter>;

const defaultDiscoveryResult: ModuleRelevantDiscoveryResult = {
  modules: [
    {
      name: '@thonnas/tm-example',
      version: '1.0.0',
      path: '/repo/components/dummy-api/modules/tm-example',
      packagePath: '/repo/components/dummy-api/modules/tm-example/thonnas-package.json',
      package: { name: '@thonnas/tm-example', version: '1.0.0', thonnas: { package_type: 'module' } },
      parentComponent: '@thonnas/dummy-api',
      parentComponentPath: '/repo/components/dummy-api',
    },
  ],
  moduleOwnedFiles: [],
  referencingFiles: [],
};

describe('ModuleValidateCommand', () => {
  const defaultOpts: GlobalOptions = { yes: true };

  beforeEach(() => {
    jest.resetAllMocks();
    process.exitCode = undefined as unknown as number;
    mockedDiscover.mockResolvedValue(defaultDiscoveryResult);
    (mockedFs.pathExists as jest.Mock).mockResolvedValue(false);
    (mockedFs.readFile as unknown as jest.Mock).mockResolvedValue('');
  });

  it('should fail when README.md is missing', async () => {
    (mockedFs.pathExists as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('README.md')) return false;
      if (s.endsWith('.rulesync/rules/dummy-api-tm-example.md')) return true;
      return false;
    });
    const cmd = new ModuleValidateCommand(defaultOpts, 'tm-example');
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('Validation failed'));
  });

  it('should pass when README and rules files exist and non-empty', async () => {
    (mockedFs.pathExists as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('README.md')) return true;
      if (s.endsWith('.rulesync/rules/dummy-api-tm-example.md')) return true;
      return false;
    });
    (mockedFs.readFile as unknown as jest.Mock).mockImplementation(async (p: string) => {
      const s = String(p).replace(/\\/g, '/');
      if (s.endsWith('README.md')) return '# Module';
      if (s.endsWith('dummy-api-tm-example.md')) return '# Strategy refs';
      return '';
    });
    const cmd = new ModuleValidateCommand(defaultOpts, 'tm-example');
    await cmd.execute();

    expect(process.exitCode).toBe(0);
    expect(mockedOutput.success).toHaveBeenCalled();
  });

  it('should reject module name without tm- prefix', async () => {
    const cmd = new ModuleValidateCommand(defaultOpts, 'example');
    await cmd.execute();

    expect(process.exitCode).toBe(1);
    expect(mockedOutput.error).toHaveBeenCalledWith(expect.stringContaining('tm-'));
  });
});

