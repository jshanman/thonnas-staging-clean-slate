import { windowsPathToGitBashPath, formatPathForShellCopyPaste } from '../shell-display-path';

describe('windowsPathToGitBashPath', () => {
  it('converts drive-letter paths with backslashes', () => {
    expect(windowsPathToGitBashPath('C:\\code\\thonnas\\dist\\pkg.tgz')).toBe(
      '/c/code/thonnas/dist/pkg.tgz',
    );
  });

  it('converts drive-letter paths with forward slashes', () => {
    expect(windowsPathToGitBashPath('C:/code/thonnas/dist/pkg.tgz')).toBe(
      '/c/code/thonnas/dist/pkg.tgz',
    );
  });

  it('lowercases drive letter', () => {
    expect(windowsPathToGitBashPath('D:\\temp')).toBe('/d/temp');
  });

  it('normalizes UNC paths to forward slashes', () => {
    expect(windowsPathToGitBashPath('\\\\server\\share\\folder\\file.tgz')).toBe(
      '//server/share/folder/file.tgz',
    );
  });
});

describe('formatPathForShellCopyPaste', () => {
  (process.platform !== 'win32' ? it : it.skip)('on posix leaves path as-is', () => {
    expect(formatPathForShellCopyPaste('/tmp/a.tgz')).toBe('/tmp/a.tgz');
  });

  (process.platform === 'win32' ? it : it.skip)('on win32 converts absolute path', () => {
    expect(formatPathForShellCopyPaste('C:\\code\\x.tgz')).toBe('/c/code/x.tgz');
  });
});

