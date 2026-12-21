import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { CommandBase } from '../../../lib/command-base';
import { Logger } from '../../../lib/logger';
import { OutputFormatter } from '../../../lib/output-formatter';
import { validateSourcePath } from '../../../lib/dev-links-file';
import * as worktree from '../../../lib/dev-link-worktree';
import * as symlink from '../../../lib/dev-link-symlink';
import { LibDevLinkCommand } from '../dev-link';

jest.mock('../../../lib/dev-links-file', () => ({
  ...jest.requireActual('../../../lib/dev-links-file'),
  validateSourcePath: jest.fn(),
}));
jest.mock('../../../lib/dev-link-worktree');
jest.mock('../../../lib/dev-link-symlink');

describe('LibDevLinkCommand', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-lib-dest-link-'));
    jest.spyOn(CommandBase.prototype as any, 'runPreflightChecks').mockResolvedValue(undefined);
    jest.spyOn(Logger, 'info').mockImplementation(() => undefined);
    jest.spyOn(Logger, 'error').mockImplementation(() => undefined);
    jest.spyOn(OutputFormatter, 'success').mockImplementation(() => undefined);
    (validateSourcePath as jest.Mock).mockResolvedValue(path.join(tempDir, 'src-lib'));
    (worktree.getGitRoot as jest.Mock).mockReturnValue(path.join(tempDir, 'src-lib'));
    (worktree.ensureSourceRepoClean as jest.Mock).mockImplementation(() => undefined);
    (worktree.getTargetProjectSlug as jest.Mock).mockReturnValue('demo');
    (worktree.getWorktreeName as jest.Mock).mockReturnValue('sdk-thonnas-demo');
    (worktree.getWorktreeBranchName as jest.Mock).mockReturnValue('worktree/sdk-thonnas-demo');
    (worktree.getWorktreePathAbsolute as jest.Mock).mockReturnValue(
      path.join(tempDir, 'worktrees', 'sdk-thonnas-demo'),
    );
    (worktree.getWorktreePathRelative as jest.Mock).mockReturnValue('../worktrees/sdk-thonnas-demo');
    (worktree.getWorktreeCurrentBranch as jest.Mock).mockReturnValue('worktree/sdk-thonnas-demo');
    (worktree.isExistingWorktree as jest.Mock).mockResolvedValue(false);
    (worktree.createWorktree as jest.Mock).mockImplementation(() => undefined);
    (symlink.createDevLink as jest.Mock).mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await fs.remove(tempDir);
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('prints JSON links from lib-dev-links.json', async () => {
    await fs.ensureDir(path.join(tempDir, '.thonnas'));
    await fs.writeJson(path.join(tempDir, '.thonnas', 'lib-dev-links.json'), {
      schema_version: '1.0',
      lib_dev_links: {
        'sdk-thonnas': {
          source: '/src',
          worktree_path: '.thonnas/worktrees/sdk-thonnas',
          branch: 'b',
          package_root: '.',
          linked_path: '.thonnas/libs/sdk-thonnas',
        },
      },
    });

    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    await new LibDevLinkCommand({ json: true, projectRoot: tempDir } as any, { list: true }).execute();
    const payload = JSON.parse(String(logSpy.mock.calls[0][0]));
    expect(payload.ok).toBe(true);
    expect(payload.links['sdk-thonnas'].source).toBe('/src');
  });

  it('logs an empty dest-link list in text mode', async () => {
    await new LibDevLinkCommand({ projectRoot: tempDir, quiet: true } as any, { list: true }).execute();
    expect(Logger.info).toHaveBeenCalledWith(expect.stringMatching(/No lib dest-links/));
  });

  it('requires --lib and --source when not listing', async () => {
    const cmd = new LibDevLinkCommand({ projectRoot: tempDir, quiet: true } as any, {});
    await expect(cmd.execute()).rejects.toThrow(/--lib/);
  });

  it('rejects combining --list with --apply or --lib', async () => {
    await expect(
      new LibDevLinkCommand({ projectRoot: tempDir, quiet: true } as any, {
        list: true,
        apply: true,
      }).execute(),
    ).rejects.toThrow(/Cannot combine --list with --apply/);
    await expect(
      new LibDevLinkCommand({ projectRoot: tempDir, quiet: true } as any, {
        list: true,
        lib: 'sdk-thonnas',
      }).execute(),
    ).rejects.toThrow(/Cannot combine --list\/--apply with --lib/);
  });

  it('rejects mismatched --lib and --name', async () => {
    await expect(
      new LibDevLinkCommand({ projectRoot: tempDir, quiet: true } as any, {
        lib: 'sdk-thonnas',
        name: 'other',
        source: '../src',
      }).execute(),
    ).rejects.toThrow(/must match/);
  });

  it('creates a dest-link worktree and records state', async () => {
    const source = path.join(tempDir, 'src-lib');
    await fs.ensureDir(source);
    await fs.writeJson(path.join(source, 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
    });
    const worktreeAbs = path.join(tempDir, 'worktrees', 'sdk-thonnas-demo');
    (worktree.getWorktreePathAbsolute as jest.Mock).mockReturnValue(worktreeAbs);

    await new LibDevLinkCommand({ json: true, projectRoot: tempDir } as any, {
      lib: '@thonnas/sdk-thonnas',
      source: source,
    }).execute();

    expect(worktree.createWorktree).toHaveBeenCalled();
    expect(symlink.createDevLink).toHaveBeenCalled();
    const recorded = await fs.readJson(path.join(tempDir, '.thonnas', 'lib-dev-links.json'));
    expect(recorded.lib_dev_links['sdk-thonnas'].source).toBe(source);
    expect(OutputFormatter.success).not.toHaveBeenCalled();
  });

  it('prints a text success when creating a dest-link without --json', async () => {
    const source = path.join(tempDir, 'src-lib');
    await fs.ensureDir(source);
    await fs.writeJson(path.join(source, 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
    });
    await fs.ensureDir(path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas'));
    await new LibDevLinkCommand({ projectRoot: tempDir } as any, {
      lib: 'sdk-thonnas',
      source,
    }).execute();
    expect(OutputFormatter.success).toHaveBeenCalledWith(expect.stringMatching(/Lib dest-link created/));
  });

  it('reuses an existing worktree instead of creating one', async () => {
    const source = path.join(tempDir, 'src-lib');
    await fs.ensureDir(source);
    await fs.writeJson(path.join(source, 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
    });
    (worktree.isExistingWorktree as jest.Mock).mockResolvedValue(true);

    await new LibDevLinkCommand({ quiet: true, projectRoot: tempDir } as any, {
      lib: 'sdk-thonnas',
      source,
    }).execute();
    expect(worktree.createWorktree).not.toHaveBeenCalled();
    expect(symlink.createDevLink).toHaveBeenCalled();
  });

  it('throws when source is not a git repo', async () => {
    (worktree.getGitRoot as jest.Mock).mockReturnValue(null);
    await expect(
      new LibDevLinkCommand({ quiet: true, projectRoot: tempDir } as any, {
        lib: 'sdk-thonnas',
        source: '/nope',
      }).execute(),
    ).rejects.toThrow(/not inside a git repository/);
  });

  it('throws when --lib does not match the package install key', async () => {
    const source = path.join(tempDir, 'src-lib');
    await fs.ensureDir(source);
    await fs.writeJson(path.join(source, 'thonnas-package.json'), {
      name: '@thonnas/other',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'other' },
    });
    await expect(
      new LibDevLinkCommand({ quiet: true, projectRoot: tempDir } as any, {
        lib: 'sdk-thonnas',
        source,
      }).execute(),
    ).rejects.toThrow(/does not match package install key/);
  });

  it('resolves a lib at {gitRoot}/{key} (thonnas-libs layout) when the repo root has no manifest', async () => {
    const source = path.join(tempDir, 'src-lib');
    await fs.ensureDir(path.join(source, 'sdk-thonnas'));
    await fs.writeJson(path.join(source, 'sdk-thonnas', 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
    });
    await new LibDevLinkCommand({ quiet: true, projectRoot: tempDir } as any, {
      lib: 'sdk-thonnas',
      source,
    }).execute();
    expect(symlink.createDevLink).toHaveBeenCalled();
  });

  it('resolves a lib under libs/{key} when the repo root has no manifest', async () => {
    const source = path.join(tempDir, 'src-lib');
    await fs.ensureDir(path.join(source, 'libs', 'sdk-thonnas'));
    await fs.writeJson(path.join(source, 'libs', 'sdk-thonnas', 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
    });
    await new LibDevLinkCommand({ quiet: true, projectRoot: tempDir } as any, {
      lib: 'sdk-thonnas',
      source,
    }).execute();
    expect(symlink.createDevLink).toHaveBeenCalled();
  });

  it('applies recorded dest-links and refuses a real directory', async () => {
    await fs.ensureDir(path.join(tempDir, '.thonnas'));
    await fs.writeJson(path.join(tempDir, '.thonnas', 'lib-dev-links.json'), {
      schema_version: '1.0',
      lib_dev_links: {
        'sdk-thonnas': {
          source: path.join(tempDir, 'src-lib'),
          worktree_path: 'worktrees/sdk',
          branch: 'worktree/sdk',
          package_root: '.',
          linked_path: '.thonnas/libs/sdk-thonnas',
        },
      },
    });
    (worktree.isExistingWorktree as jest.Mock).mockResolvedValue(true);
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    await new LibDevLinkCommand({ json: true, projectRoot: tempDir } as any, { apply: true }).execute();
    expect(JSON.parse(String(logSpy.mock.calls[0][0])).created).toEqual(['sdk-thonnas']);

    await fs.ensureDir(path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas'));
    await fs.writeFile(path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas', 'file.txt'), 'real');
    logSpy.mockClear();
    await new LibDevLinkCommand({ json: true, projectRoot: tempDir } as any, { apply: true }).execute();
    const failed = JSON.parse(String(logSpy.mock.calls[0][0]));
    expect(failed.ok).toBe(false);
    expect(failed.failed).toEqual(['sdk-thonnas']);
  });

  it('covers command metadata, --source required, nested layouts, and apply edge cases', async () => {
    const cmd = new LibDevLinkCommand({ projectRoot: tempDir } as any, { list: true });
    expect(cmd.getCommandName()).toBe('lib dest-link');
    expect(cmd.getTransactionId()).toMatch(/^lib-dest-link-/);

    await expect(
      new LibDevLinkCommand({ quiet: true, projectRoot: tempDir } as any, { lib: 'sdk-thonnas' }).execute(),
    ).rejects.toThrow(/--source/);

    const source = path.join(tempDir, 'src-lib');
    await fs.ensureDir(source);
    await fs.writeJson(path.join(source, 'thonnas-package.json'), {
      name: '@thonnas/app',
      thonnas: { package_type: 'component', key: 'app' },
    });
    await expect(
      new LibDevLinkCommand({ quiet: true, projectRoot: tempDir } as any, {
        lib: 'sdk-thonnas',
        source,
      }).execute(),
    ).rejects.toThrow(/not a lib/);

    await fs.remove(path.join(source, 'thonnas-package.json'));
    await fs.ensureDir(path.join(source, 'components', 'sdk-thonnas'));
    await fs.writeJson(path.join(source, 'components', 'sdk-thonnas', 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
    });
    await new LibDevLinkCommand({ quiet: true, projectRoot: tempDir } as any, {
      lib: 'sdk-thonnas',
      source,
    }).execute();

    await fs.remove(path.join(source, 'components'));
    await expect(
      new LibDevLinkCommand({ quiet: true, projectRoot: tempDir } as any, {
        lib: 'missing',
        source,
      }).execute(),
    ).rejects.toThrow(/Could not find a lib package/);

    const blocked = path.join(tempDir, 'worktrees', 'sdk-thonnas-demo');
    await fs.ensureDir(blocked);
    (worktree.isExistingWorktree as jest.Mock).mockResolvedValue(false);
    await fs.writeJson(path.join(source, 'thonnas-package.json'), {
      name: '@thonnas/sdk-thonnas',
      version: '1.0.0',
      thonnas: { package_type: 'lib', key: 'sdk-thonnas' },
    });
    await expect(
      new LibDevLinkCommand({ quiet: true, projectRoot: tempDir } as any, {
        lib: 'sdk-thonnas',
        source,
      }).execute(),
    ).rejects.toThrow(/not a git worktree/);

    await fs.ensureDir(path.join(tempDir, '.thonnas'));
    await fs.writeJson(path.join(tempDir, '.thonnas', 'lib-dev-links.json'), {
      schema_version: '1.0',
      lib_dev_links: {
        'sdk-thonnas': {
          source: '',
          worktree_path: 'worktrees/sdk',
          branch: 'b',
          package_root: '.',
          linked_path: '.thonnas/libs/sdk-thonnas',
        },
      },
    });
    (worktree.isExistingWorktree as jest.Mock).mockResolvedValue(false);
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    await new LibDevLinkCommand({ json: true, projectRoot: tempDir } as any, { apply: true }).execute();
    expect(JSON.parse(String(logSpy.mock.calls[0][0])).failed).toContain('sdk-thonnas');

    await fs.writeJson(path.join(tempDir, '.thonnas', 'lib-dev-links.json'), {
      schema_version: '1.0',
      lib_dev_links: {
        'sdk-thonnas': {
          source: source,
          worktree_path: 'worktrees/sdk',
          branch: 'b',
          package_root: '.',
          linked_path: '.thonnas/libs/sdk-thonnas',
        },
      },
    });
    (worktree.isExistingWorktree as jest.Mock).mockResolvedValue(true);
    await new LibDevLinkCommand({ projectRoot: tempDir } as any, { apply: true }).execute();
    expect(OutputFormatter.success).toHaveBeenCalledWith(expect.stringMatching(/Applied/));
  });

  it('lists recorded dest-links in text mode and recreates missing worktrees on apply', async () => {
    await fs.ensureDir(path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas'));
    await fs.writeJson(path.join(tempDir, '.thonnas', 'lib-dev-links.json'), {
      schema_version: '1.0',
      lib_dev_links: {
        'sdk-thonnas': {
          source: path.join(tempDir, 'src-lib'),
          worktree_path: 'worktrees/sdk',
          branch: 'b',
          package_root: '.',
          linked_path: '.thonnas/libs/sdk-thonnas',
        },
      },
    });
    await new LibDevLinkCommand({ projectRoot: tempDir } as any, { list: true }).execute();
    expect(Logger.info).toHaveBeenCalledWith(expect.stringMatching(/sdk-thonnas/));

    (worktree.isExistingWorktree as jest.Mock).mockResolvedValue(false);
    await new LibDevLinkCommand({ json: true, projectRoot: tempDir } as any, { apply: true }).execute();
    expect(worktree.createWorktree).toHaveBeenCalled();
  });

  it('replaces an existing dest symlink when applying recorded links', async () => {
    const source = path.join(tempDir, 'src-lib');
    const linkPath = path.join(tempDir, '.thonnas', 'libs', 'sdk-thonnas');
    const previousTarget = path.join(tempDir, 'previous-lib-copy');
    await fs.ensureDir(previousTarget);
    await fs.ensureDir(path.dirname(linkPath));
    await fs.symlink(previousTarget, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    await fs.writeJson(path.join(tempDir, '.thonnas', 'lib-dev-links.json'), {
      schema_version: '1.0',
      lib_dev_links: {
        'sdk-thonnas': {
          source,
          worktree_path: 'worktrees/sdk',
          branch: 'b',
          package_root: '.',
          linked_path: '.thonnas/libs/sdk-thonnas',
        },
      },
    });
    (worktree.isExistingWorktree as jest.Mock).mockResolvedValue(true);
    const logSpy = jest.spyOn(console, 'log').mockImplementation();
    await new LibDevLinkCommand({ json: true, projectRoot: tempDir } as any, { apply: true }).execute();
    expect(symlink.createDevLink).toHaveBeenCalled();
    expect(JSON.parse(String(logSpy.mock.calls[0][0])).created).toContain('sdk-thonnas');
  });
});

