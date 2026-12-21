import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import * as tar from 'tar';
import { LibPackageGenerator } from '../lib-package-generator';

describe('LibPackageGenerator', () => {
  let tempDir: string;
  let libDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-lib-generator-'));
    libDir = path.join(tempDir, 'sdk-thonnas');
    await fs.ensureDir(libDir);
    await fs.writeJson(path.join(libDir, 'thonnas-package.json'), {
      name: '@acme/sdk-thonnas',
      version: '1.2.3',
      thonnas: {
        package_type: 'lib',
        key: 'sdk-thonnas',
        lib_type: 'sdk',
        exported_assets: {
          rulesync: ['.rulesync'],
        },
      },
    }, { spaces: 2 });
    await fs.outputFile(path.join(libDir, 'README.md'), '# SDK Thonnas\n');
    await fs.outputFile(path.join(libDir, 'docs', 'package-overview.md'), 'An overview of SDK Thonnas.\n');
    await fs.outputFile(path.join(libDir, 'docs', 'changelog.1.2.3.md'), '## 1.2.3\n- Initial release\n');
    await fs.outputFile(path.join(libDir, '.rulesync', 'rules', 'sdk.md'), 'Rule content\n');
    await fs.outputFile(path.join(libDir, 'node_modules', 'ignored', 'index.js'), 'ignored\n');
    await fs.outputFile(path.join(libDir, 'dist', 'old.txt'), 'ignored\n');
    await fs.outputFile(path.join(libDir, '.git', 'HEAD'), 'ignored\n');
    await fs.outputFile(path.join(libDir, 'debug.log'), 'ignored\n');
  });

  afterEach(async () => {
    await fs.remove(tempDir);
  });

  it('builds package-ready lib content into dist and excludes generated/temp directories', async () => {
    const generator = new LibPackageGenerator();

    const result = await generator.buildDist(libDir);

    expect(result.packageDir.replace(/\\/g, '/')).toMatch(/dist\/@acme\/sdk-thonnas-1\.2\.3$/);
    await expect(fs.pathExists(path.join(result.packageDir, 'thonnas-package.json'))).resolves.toBe(true);
    await expect(fs.pathExists(path.join(result.packageDir, '.rulesync', 'rules', 'sdk.md'))).resolves.toBe(true);
    await expect(fs.pathExists(path.join(result.packageDir, 'node_modules'))).resolves.toBe(false);
    await expect(fs.pathExists(path.join(result.packageDir, 'dist', 'old.txt'))).resolves.toBe(true);
    await expect(fs.pathExists(path.join(result.packageDir, '.git'))).resolves.toBe(false);
    await expect(fs.pathExists(path.join(result.packageDir, 'debug.log'))).resolves.toBe(false);
    expect(result.fileCount).toBeGreaterThanOrEqual(4);
  });

  it('ships nested package emit under modules/*/dist and does not parse package.json', async () => {
    await fs.outputFile(
      path.join(libDir, 'modules', 'contracts', 'src', 'index.ts'),
      'export const ok = true;\n',
    );
    await fs.outputFile(
      path.join(libDir, 'modules', 'contracts', 'dist', 'index.js'),
      'export const ok = true;\n',
    );

    const generator = new LibPackageGenerator();
    const result = await generator.buildDist(libDir);
    await expect(
      fs.pathExists(path.join(result.packageDir, 'modules', 'contracts', 'dist', 'index.js')),
    ).resolves.toBe(true);
    await expect(
      fs.pathExists(path.join(result.packageDir, 'modules', 'contracts', 'src', 'index.ts')),
    ).resolves.toBe(true);
  });

  it('excludes lib pack staging tree dist/@scope/ from copied package contents', async () => {
    await fs.outputFile(
      path.join(libDir, 'dist', '@acme', 'sdk-thonnas-1.2.3', 'stale.tgz'),
      'stale\n',
    );
    const generator = new LibPackageGenerator();
    const result = await generator.buildDist(libDir);
    await expect(
      fs.pathExists(path.join(result.packageDir, 'dist', '@acme', 'sdk-thonnas-1.2.3', 'stale.tgz')),
    ).resolves.toBe(false);
  });

  it('packs a built lib package and writes publish metadata', async () => {
    const generator = new LibPackageGenerator();
    const build = await generator.buildDist(libDir);

    const result = await generator.packDist(build.packageDir);

    await expect(fs.pathExists(result.tarballPath)).resolves.toBe(true);
    await expect(fs.pathExists(result.metaPath)).resolves.toBe(true);

    const meta = await fs.readJson(result.metaPath);
    expect(meta.name).toBe('@acme/sdk-thonnas');
    expect(meta.version).toBe('1.2.3');
    expect(meta.thonnas.package_type).toBe('lib');
    expect(meta.dist.patchCount).toBe(0);
    expect(meta.checksums.sha512).toEqual(expect.any(String));

    const extractDir = path.join(tempDir, 'extract');
    await fs.ensureDir(extractDir);
    await tar.extract({ file: result.tarballPath, cwd: extractDir });
    await expect(fs.pathExists(path.join(extractDir, 'sdk-thonnas-1.2.3', 'thonnas-package.json'))).resolves.toBe(true);
  });

  it('rejects a build missing docs/package-overview.md or docs/changelog.<version>.md', async () => {
    await fs.remove(path.join(libDir, 'docs', 'package-overview.md'));

    const generator = new LibPackageGenerator();
    await expect(generator.buildDist(libDir)).rejects.toThrow(
      /Missing required package doc\(s\).*docs\/package-overview\.md/,
    );
  });

  it('rejects non-lib packages', async () => {
    await fs.writeJson(path.join(libDir, 'thonnas-package.json'), {
      name: '@thonnas/api-nest',
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
      },
    });

    const generator = new LibPackageGenerator();
    await expect(generator.buildDist(libDir)).rejects.toThrow(/not a lib package/);
  });

  it('writes thonnas-update.json increment when --prev-version is set without dropping the full copy', async () => {
    const prevDir = path.join(tempDir, 'sdk-prev');
    await fs.copy(libDir, prevDir);
    await fs.outputFile(path.join(prevDir, 'legacy.md'), 'old file\n');
    await fs.outputFile(path.join(libDir, 'README.md'), '# SDK Thonnas v2\n');
    await fs.outputFile(path.join(libDir, 'NEW.md'), 'added\n');
    await fs.writeJson(path.join(prevDir, 'thonnas-package.json'), {
      name: '@acme/sdk-thonnas',
      version: '1.2.2',
      thonnas: {
        package_type: 'lib',
        key: 'sdk-thonnas',
        lib_type: 'sdk',
      },
    });

    const generator = new LibPackageGenerator();
    const result = await generator.buildDist(libDir, undefined, prevDir);

    expect(result.fromVersion).toBe('1.2.2');
    expect(result.update).toEqual(expect.objectContaining({
      added: expect.any(Number),
      modified: expect.any(Number),
      deleted: expect.any(Number),
    }));
    expect(result.update!.deleted).toBeGreaterThanOrEqual(1);
    expect(result.update!.added).toBeGreaterThanOrEqual(1);
    await expect(fs.pathExists(path.join(result.packageDir, 'README.md'))).resolves.toBe(true);
    await expect(fs.pathExists(path.join(result.packageDir, 'NEW.md'))).resolves.toBe(true);
    const update = await fs.readJson(path.join(result.packageDir, 'thonnas-update.json'));
    expect(update.from_version).toBe('1.2.2');
    expect(update.deleted).toEqual(expect.arrayContaining(['legacy.md']));
    expect(update.added).toEqual(expect.arrayContaining(['NEW.md']));
  });

  it('asks for a lazily supplied previous-version path only after validation (FEAT-014)', async () => {
    const lazy = jest.fn(async () => undefined);
    await fs.remove(path.join(libDir, 'docs', 'package-overview.md'));

    const generator = new LibPackageGenerator();
    await expect(generator.buildDist(libDir, undefined, lazy)).rejects.toThrow(/Missing required package doc/);
    expect(lazy).not.toHaveBeenCalled();
  });

  it('uses a lazily supplied previous-version path like a plain one, reading its version', async () => {
    const prevDir = path.join(tempDir, 'snapshot-tree');
    await fs.copy(libDir, prevDir);
    await fs.writeJson(path.join(prevDir, 'thonnas-package.json'), {
      name: '@acme/sdk-thonnas',
      version: '1.2.0',
      thonnas: { package_type: 'lib', key: 'sdk-thonnas', lib_type: 'sdk' },
    });
    await fs.outputFile(path.join(libDir, 'README.md'), '# changed\n');

    const generator = new LibPackageGenerator();
    const result = await generator.buildDist(libDir, undefined, async () => prevDir);

    expect(result.fromVersion).toBe('1.2.0');
    expect(result.update!.modified).toBeGreaterThanOrEqual(1);
  });

  it('treats an empty previous tree as a baseline where every file is added (first snapshot)', async () => {
    const prevDir = path.join(tempDir, 'empty-prev');
    await fs.ensureDir(prevDir);

    const generator = new LibPackageGenerator();
    const result = await generator.buildDist(libDir, undefined, prevDir);

    expect(result.update!.added).toBeGreaterThan(0);
    expect(result.update!.modified).toBe(0);
    expect(result.update!.deleted).toBe(0);
  });

  it('rejects a previous-version path that does not exist', async () => {
    const generator = new LibPackageGenerator();
    await expect(generator.buildDist(libDir, undefined, path.join(tempDir, 'no-such-prev'))).rejects.toThrow(
      /Previous version path does not exist/,
    );
  });
});

