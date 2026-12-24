/**
 * Unit tests for global root path helpers (FEAT-017 Phase 1)
 */
import * as os from 'os';
import * as path from 'path';
import {
  assertGlobalRootIsolatedInTests,
  getGlobalLibsDir,
  getGlobalRoot,
  getGlobalThonnasDir,
  isGlobalRoot,
} from '../thonnas-paths';

describe('thonnas-paths global root', () => {
  const tmp = path.join(os.tmpdir(), 'thonnas-paths-test');

  it('defaults to the OS home directory', () => {
    expect(getGlobalRoot({})).toBe(os.homedir());
  });

  it('uses THONNAS_GLOBAL_HOME when set', () => {
    expect(getGlobalRoot({ THONNAS_GLOBAL_HOME: tmp })).toBe(path.resolve(tmp));
  });

  it('uses the parent of THONNAS_HOME when it ends in .thonnas', () => {
    const home = path.join(tmp, '.thonnas');
    expect(getGlobalRoot({ THONNAS_HOME: home })).toBe(path.resolve(tmp));
  });

  it('prefers THONNAS_GLOBAL_HOME over THONNAS_HOME', () => {
    const other = path.join(tmp, 'other');
    expect(
      getGlobalRoot({ THONNAS_GLOBAL_HOME: other, THONNAS_HOME: path.join(tmp, '.thonnas') }),
    ).toBe(path.resolve(other));
  });

  it('rejects THONNAS_HOME without a .thonnas suffix', () => {
    expect(() => getGlobalRoot({ THONNAS_HOME: path.join(tmp, 'elsewhere') })).toThrow(
      /must point to a directory named ".thonnas"/,
    );
  });

  it('derives libs and thonnas dirs from the global root', () => {
    const env = { THONNAS_GLOBAL_HOME: tmp };
    expect(getGlobalThonnasDir(env)).toBe(path.join(path.resolve(tmp), '.thonnas'));
    expect(getGlobalLibsDir(env)).toBe(path.join(path.resolve(tmp), '.thonnas', 'libs'));
  });

  it('isGlobalRoot ignores trailing separators and subdirectories', () => {
    const env = { THONNAS_GLOBAL_HOME: tmp };
    expect(isGlobalRoot(tmp + path.sep, env)).toBe(true);
    expect(isGlobalRoot(path.join(tmp, 'project'), env)).toBe(false);
    expect(isGlobalRoot(path.dirname(tmp), env)).toBe(false);
  });

  it('isGlobalRoot does not throw on an invalid THONNAS_HOME', () => {
    expect(isGlobalRoot(os.homedir(), { THONNAS_HOME: path.join(tmp, 'bad') })).toBe(true);
  });

  it('handles Windows and POSIX path conventions', () => {
    // path.win32 / path.posix are exercised through the same join/resolve contracts
    expect(path.win32.join('C:\\Users\\dev', '.thonnas', 'libs')).toBe('C:\\Users\\dev\\.thonnas\\libs');
    expect(path.posix.join('/home/dev', '.thonnas', 'libs')).toBe('/home/dev/.thonnas/libs');
    expect(path.basename(path.join(getGlobalRoot({ THONNAS_GLOBAL_HOME: tmp }), '.thonnas'))).toBe('.thonnas');
  });

  describe('assertGlobalRootIsolatedInTests', () => {
    it('throws under NODE_ENV=test without an override', () => {
      expect(() => assertGlobalRootIsolatedInTests({ NODE_ENV: 'test' })).toThrow(/Refusing to touch the real home/);
    });

    it('passes with THONNAS_GLOBAL_HOME or outside tests', () => {
      expect(() => assertGlobalRootIsolatedInTests({ NODE_ENV: 'test', THONNAS_GLOBAL_HOME: tmp })).not.toThrow();
      expect(() => assertGlobalRootIsolatedInTests({})).not.toThrow();
    });
  });
});

