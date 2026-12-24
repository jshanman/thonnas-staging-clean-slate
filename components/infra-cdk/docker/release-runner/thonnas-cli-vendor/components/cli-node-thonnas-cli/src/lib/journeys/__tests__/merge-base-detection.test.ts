import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { detectDefaultBranch, resolveMergeBase } from '../merge-base-detection';

describe('merge-base-detection', () => {
  let projectRoot: string;

  function git(cmd: string): void {
    execSync(`git ${cmd}`, { cwd: projectRoot, stdio: 'ignore' });
  }

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'merge-base-'));
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  it('detects local "main" when no remote origin/HEAD is set', async () => {
    git('init -q -b main');
    execSync('git config user.email t@t.com', { cwd: projectRoot, stdio: 'ignore' });
    execSync('git config user.name t', { cwd: projectRoot, stdio: 'ignore' });
    await fs.writeFile(path.join(projectRoot, 'a.txt'), 'a', 'utf8');
    git('add -A');
    git('commit -q -m init');
    const branch = await detectDefaultBranch(projectRoot);
    expect(branch).toBe('main');
  });

  it('falls back to local "master" when "main" does not exist', async () => {
    git('init -q -b master');
    execSync('git config user.email t@t.com', { cwd: projectRoot, stdio: 'ignore' });
    execSync('git config user.name t', { cwd: projectRoot, stdio: 'ignore' });
    await fs.writeFile(path.join(projectRoot, 'a.txt'), 'a', 'utf8');
    git('add -A');
    git('commit -q -m init');
    const branch = await detectDefaultBranch(projectRoot);
    expect(branch).toBe('master');
  });

  it('throws a clear error when neither "main" nor "master" exists and there is no remote HEAD', async () => {
    git('init -q -b some-other-name');
    execSync('git config user.email t@t.com', { cwd: projectRoot, stdio: 'ignore' });
    execSync('git config user.name t', { cwd: projectRoot, stdio: 'ignore' });
    await fs.writeFile(path.join(projectRoot, 'a.txt'), 'a', 'utf8');
    git('add -A');
    git('commit -q -m init');
    await expect(detectDefaultBranch(projectRoot)).rejects.toThrow(/Pass --base <ref> explicitly/);
  });

  it('resolveMergeBase returns the explicit base unchanged when provided', async () => {
    const result = await resolveMergeBase(projectRoot, 'some-explicit-ref');
    expect(result).toBe('some-explicit-ref');
  });

  it('resolveMergeBase computes the real merge-base against a feature branch', async () => {
    git('init -q -b main');
    execSync('git config user.email t@t.com', { cwd: projectRoot, stdio: 'ignore' });
    execSync('git config user.name t', { cwd: projectRoot, stdio: 'ignore' });
    await fs.writeFile(path.join(projectRoot, 'a.txt'), 'a', 'utf8');
    git('add -A');
    git('commit -q -m init');
    const initCommit = execSync('git rev-parse HEAD', { cwd: projectRoot }).toString().trim();
    git('checkout -q -b feature');
    await fs.writeFile(path.join(projectRoot, 'a.txt'), 'ab', 'utf8');
    git('add -A');
    git('commit -q -m "feature commit"');
    const base = await resolveMergeBase(projectRoot);
    expect(base).toBe(initCommit);
  });
});

