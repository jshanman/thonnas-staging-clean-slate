/**
 * Unit tests for .gitignore dev-links section parse and write.
 */

import * as fs from 'fs-extra';
import {
  readGitignoreDevLinksSection,
  writeGitignoreDevLinksSection,
} from '../gitignore-dev-links-section';

jest.mock('fs-extra');

const mockedFs = fs as jest.Mocked<typeof fs>;

const BEGIN =
  '# --- Begin: thonnas dev-links (do not edit; managed by thonnas component dev-link / dev-unlink) ---';
const END = '# --- End: thonnas dev-links ---';

describe('gitignore-dev-links-section', () => {
  const gitignorePath = '/repo/.gitignore';

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('readGitignoreDevLinksSection', () => {
    it('returns empty managed when file does not exist', async () => {
      (mockedFs.pathExists as jest.Mock).mockResolvedValue(false);
      const result = await readGitignoreDevLinksSection(gitignorePath);
      expect(result.beforeSection).toBe('');
      expect(result.managedLines).toEqual([]);
      expect(result.afterSection).toBe('');
    });

    it('returns empty managed when section markers missing', async () => {
      (mockedFs.pathExists as jest.Mock).mockResolvedValue(true);
      (mockedFs.readFile as unknown as jest.Mock).mockResolvedValue('node_modules/\n.env\n');
      const result = await readGitignoreDevLinksSection(gitignorePath);
      expect(result.beforeSection).toBe('node_modules/\n.env\n');
      expect(result.managedLines).toEqual([]);
    });

    it('parses managed lines between markers', async () => {
      (mockedFs.pathExists as jest.Mock).mockResolvedValue(true);
      (mockedFs.readFile as unknown as jest.Mock).mockResolvedValue(
        `node_modules/\n${BEGIN}\ncomponents/foo\ncomponents/bar\n${END}\n.env\n`,
      );
      const result = await readGitignoreDevLinksSection(gitignorePath);
      expect(result.beforeSection).toContain('node_modules/');
      expect(result.managedLines).toEqual(['components/foo', 'components/bar']);
      expect(result.afterSection).toContain('.env');
    });
  });

  describe('writeGitignoreDevLinksSection', () => {
    it('writes new section with given paths', async () => {
      (mockedFs.pathExists as jest.Mock).mockResolvedValue(true);
      (mockedFs.readFile as unknown as jest.Mock).mockResolvedValue('node_modules/\n');
      (mockedFs.ensureDir as jest.Mock).mockResolvedValue(undefined);
      (mockedFs.writeFile as unknown as jest.Mock).mockResolvedValue(undefined);

      await writeGitignoreDevLinksSection(gitignorePath, [
        'components/cli-node-thonnas-cli',
      ]);

      expect(mockedFs.writeFile).toHaveBeenCalledWith(
        gitignorePath,
        expect.stringContaining(BEGIN),
        'utf-8',
      );
      expect(mockedFs.writeFile).toHaveBeenCalledWith(
        gitignorePath,
        expect.stringContaining('components/cli-node-thonnas-cli'),
        'utf-8',
      );
      expect(mockedFs.writeFile).toHaveBeenCalledWith(
        gitignorePath,
        expect.stringContaining(END),
        'utf-8',
      );
    });

    it('deduplicates and sorts paths', async () => {
      (mockedFs.pathExists as jest.Mock).mockResolvedValue(false);
      (mockedFs.ensureDir as jest.Mock).mockResolvedValue(undefined);
      (mockedFs.writeFile as unknown as jest.Mock).mockResolvedValue(undefined);

      await writeGitignoreDevLinksSection(gitignorePath, [
        'components/b',
        'components/a',
        'components/b',
      ]);

      const content = ((mockedFs.writeFile as unknown) as jest.Mock).mock.calls[0][1];
      const lines = content.split('\n');
      const managedStart = lines.indexOf(BEGIN);
      const managedEnd = lines.indexOf(END);
      const managed = lines.slice(managedStart + 1, managedEnd).filter(Boolean);
      expect(managed).toEqual(['components/a', 'components/b']);
    });
  });
});

