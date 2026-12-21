import { createRequire } from 'module';

const loadBump = createRequire(__filename);
const { nextVersion, parseArgs, betaRelease } = loadBump('../../scripts/bump-version.js') as {
  nextVersion: (version: string, argv: string[]) => string;
  parseArgs: (argv: string[]) => { beta: boolean; preid?: string; release: string };
  betaRelease: (version: string) => 'prerelease' | 'preminor';
};

describe('bump-version', () => {
  it('defaults to patch', () => {
    expect(nextVersion('0.3.1', [])).toBe('0.3.2');
    expect(parseArgs([]).release).toBe('patch');
  });

  it('bumps minor and prerelease without preid as before', () => {
    expect(nextVersion('0.3.1', ['--minor'])).toBe('0.4.0');
    expect(nextVersion('0.3.1', ['--prerelease'])).toBe('0.3.2-0');
  });

  it('uses --preid with preminor and prerelease', () => {
    expect(nextVersion('0.3.1', ['--preminor', '--preid', 'beta'])).toBe('0.4.0-beta.0');
    expect(nextVersion('0.4.0-beta.0', ['--prerelease', '--preid', 'beta'])).toBe('0.4.0-beta.1');
    expect(nextVersion('0.3.1', ['--prerelease', '--preid=beta'])).toBe('0.3.2-beta.0');
  });

  it('treats --beta as preminor then -beta.N', () => {
    expect(betaRelease('0.3.1')).toBe('preminor');
    expect(nextVersion('0.3.1', ['--beta'])).toBe('0.4.0-beta.0');
    expect(betaRelease('0.4.0-beta.0')).toBe('prerelease');
    expect(nextVersion('0.4.0-beta.0', ['--beta'])).toBe('0.4.0-beta.1');
    expect(nextVersion('0.4.0-beta.1', ['--beta'])).toBe('0.4.0-beta.2');
  });

  it('graduates a beta prerelease with --patch', () => {
    expect(nextVersion('0.4.0-beta.2', ['--patch'])).toBe('0.4.0');
  });
});

