import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { applyCopyArtifacts, writeCopyArtifact } from '../package-artifacts';
import { hasCrLfLineEndings } from '../text-eol';

describe('package-artifacts line endings', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'package-artifacts-eol-'));
  });

  afterEach(async () => {
    await fs.remove(tempDir);
  });

  it('normalizes CRLF shell scripts when packaging copy artifacts', async () => {
    const sourceFile = path.join(tempDir, '00-init-single.sh');
    await fs.writeFile(sourceFile, '#!/bin/bash\r\nset -e\r\n', 'utf-8');

    const filesDir = path.join(tempDir, 'files');
    const entry = await writeCopyArtifact({
      sourceFile,
      filesDir,
      artifactRelativePath: 'initial/components/dbt-mongo/db-migrate/init/00-init-single.sh',
      sourcePath: 'db-migrate/init/00-init-single.sh',
      targetPath: 'components/dbt-mongo/db-migrate/init/00-init-single.sh',
      binary: false,
    });

    const packagedPath = path.join(filesDir, ...entry.file.split('/'));
    const packaged = await fs.readFile(packagedPath, 'utf-8');
    expect(hasCrLfLineEndings(packaged)).toBe(false);
    expect(packaged).toBe('#!/bin/bash\nset -e\n');
  });

  it('normalizes CRLF shell scripts when installing copy artifacts on Windows hosts', async () => {
    const projectRoot = path.join(tempDir, 'project');
    const packageRoot = path.join(tempDir, 'package');
    const sourcePath = path.join(
      packageRoot,
      'files/initial/components/dbt-mongo/db-migrate/init/00-init-single.sh',
    );
    await fs.ensureDir(path.dirname(sourcePath));
    await fs.writeFile(sourcePath, '#!/bin/bash\r\nset -e\r\n', 'utf-8');

    const results = await applyCopyArtifacts({
      projectRoot,
      packageRoot,
      copyFiles: [{
        file: 'initial/components/dbt-mongo/db-migrate/init/00-init-single.sh',
        source_path: 'db-migrate/init/00-init-single.sh',
        target_path: 'components/dbt-mongo/db-migrate/init/00-init-single.sh',
        operation: 'copy',
        mode: 'overwrite',
        size: 20,
        sha256: 'abc',
        binary: false,
      }],
    });

    expect(results[0].success).toBe(true);
    const installedPath = path.join(projectRoot, 'components/dbt-mongo/db-migrate/init/00-init-single.sh');
    const installed = await fs.readFile(installedPath, 'utf-8');
    expect(hasCrLfLineEndings(installed)).toBe(false);
    expect(installed).toBe('#!/bin/bash\nset -e\n');
  });
});

