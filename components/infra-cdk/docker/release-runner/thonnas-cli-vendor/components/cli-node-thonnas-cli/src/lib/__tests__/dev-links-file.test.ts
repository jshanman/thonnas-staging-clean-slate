/**
 * Unit tests for dev-links file load/save and validation.
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import os from 'os';
import {
  loadDevLinks,
  saveDevLinks,
  validateComponentName,
  validateSourcePath,
} from '../dev-links-file';

jest.mock('fs-extra');

const mockedFs = fs as jest.Mocked<typeof fs>;

describe('dev-links-file', () => {
  const repoRoot = path.join(os.tmpdir(), 'dev-links-test');

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('loadDevLinks', () => {
    it('returns default when file does not exist', async () => {
      (mockedFs.pathExists as jest.Mock).mockResolvedValue(false);
      const data = await loadDevLinks(repoRoot);
      expect(data.schema_version).toBe('1.0');
      expect(data.dev_links).toEqual({});
    });

    it('loads and parses existing file', async () => {
      (mockedFs.pathExists as jest.Mock).mockResolvedValue(true);
      (mockedFs.readFile as unknown as jest.Mock).mockResolvedValue(
        JSON.stringify({
          schema_version: '1.0',
          dev_links: { 'cli-node-thonnas-cli': '../thonnas-cli/components/cli-node-thonnas-cli' },
        }),
      );
      const data = await loadDevLinks(repoRoot);
      expect(data.dev_links['cli-node-thonnas-cli']).toBe(
        '../thonnas-cli/components/cli-node-thonnas-cli',
      );
    });
  });

  describe('saveDevLinks', () => {
    it('ensures dir and writes JSON with spaces', async () => {
      (mockedFs.ensureDir as jest.Mock).mockResolvedValue(undefined);
      (mockedFs.writeJson as jest.Mock).mockResolvedValue(undefined);
      await saveDevLinks(repoRoot, {
        schema_version: '1.0',
        dev_links: { foo: 'bar' },
      });
      expect(mockedFs.ensureDir).toHaveBeenCalled();
      expect(mockedFs.writeJson).toHaveBeenCalledWith(
        expect.stringContaining('dev-links.json'),
        { schema_version: '1.0', dev_links: { foo: 'bar' } },
        { spaces: 2 },
      );
    });
  });

  describe('validateComponentName', () => {
    it('accepts valid names', () => {
      expect(() => validateComponentName('api-nest')).not.toThrow();
      expect(() => validateComponentName('cli-node-thonnas-cli')).not.toThrow();
    });

    it('rejects empty', () => {
      expect(() => validateComponentName('')).toThrow('required');
      expect(() => validateComponentName('   ')).toThrow('required');
    });

    it('rejects spaces', () => {
      expect(() => validateComponentName('api nest')).toThrow('spaces');
    });

    it('rejects uppercase', () => {
      expect(() => validateComponentName('Api-nest')).toThrow('lowercase');
    });

    it('rejects tm- prefix', () => {
      expect(() => validateComponentName('tm-auth')).toThrow('tm-');
    });

    it('rejects invalid chars', () => {
      expect(() => validateComponentName('api_nest')).toThrow();
    });
  });

  describe('validateSourcePath', () => {
    it('rejects non-existent path', async () => {
      (mockedFs.pathExists as jest.Mock).mockResolvedValue(false);
      await expect(validateSourcePath(repoRoot, '/nonexistent')).rejects.toThrow(
        'does not exist',
      );
    });

    it('rejects file (not directory)', async () => {
      (mockedFs.pathExists as jest.Mock).mockResolvedValue(true);
      (mockedFs.stat as unknown as jest.Mock).mockResolvedValue({ isDirectory: () => false });
      await expect(validateSourcePath(repoRoot, '/some/file')).rejects.toThrow(
        'not a directory',
      );
    });

    it('resolves and returns path when directory exists', async () => {
      (mockedFs.pathExists as jest.Mock).mockResolvedValue(true);
      (mockedFs.stat as unknown as jest.Mock).mockResolvedValue({ isDirectory: () => true });
      const out = await validateSourcePath(repoRoot, 'external/comp');
      expect(out).toBe(path.resolve(repoRoot, 'external/comp'));
    });
  });
});

