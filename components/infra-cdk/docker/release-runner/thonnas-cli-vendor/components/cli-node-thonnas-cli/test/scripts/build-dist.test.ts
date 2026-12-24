import { createRequire } from 'module';

const loadBuildDist = createRequire(__filename);
const { shouldCopyDistEntryForSourceTarball } = loadBuildDist('../../scripts/build-dist.js') as {
  shouldCopyDistEntryForSourceTarball: (relativeFromDist: string) => boolean;
};

describe('build-dist source tarball dist filter', () => {
  it('keeps compiled CLI output', () => {
    expect(shouldCopyDistEntryForSourceTarball('')).toBe(true);
    expect(shouldCopyDistEntryForSourceTarball('.')).toBe(true);
    expect(shouldCopyDistEntryForSourceTarball('bin/thonnas.js')).toBe(true);
    expect(shouldCopyDistEntryForSourceTarball('lib/logger.js')).toBe(true);
    expect(shouldCopyDistEntryForSourceTarball('bundled-cli.cjs')).toBe(true);
    expect(shouldCopyDistEntryForSourceTarball('sea-config.json')).toBe(true);
  });

  it('omits component-pack leftovers and SEA Node downloads', () => {
    expect(shouldCopyDistEntryForSourceTarball('@thonnas')).toBe(false);
    expect(shouldCopyDistEntryForSourceTarball('@thonnas/component-cli-thonnas-0.4.0-beta.2/files/a.exe')).toBe(false);
    expect(shouldCopyDistEntryForSourceTarball('component-cli-thonnas-0.4.0-beta.2.tgz')).toBe(false);
    expect(shouldCopyDistEntryForSourceTarball('component-cli-thonnas-0.4.0-beta.2.tgz.meta.json')).toBe(false);
    expect(shouldCopyDistEntryForSourceTarball('node-win-x64/node.exe')).toBe(false);
  });
});

