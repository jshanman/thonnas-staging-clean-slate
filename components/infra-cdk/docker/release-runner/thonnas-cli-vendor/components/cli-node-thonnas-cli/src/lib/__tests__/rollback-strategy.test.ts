import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';
import { RollbackStrategy } from '../rollback-strategy';

// @intent Use empty template so git init does not copy hooks (avoids Operation not permitted in sandbox/CI)
let emptyGitTemplate: string;

const runGit = (cwd: string, command: string, options?: { env?: NodeJS.ProcessEnv }) => {
  const env = options?.env ? { ...process.env, ...options.env } : undefined;
  execSync(`git ${command}`, { cwd, stdio: 'pipe', env });
};

describe('RollbackStrategy', () => {
  let repoDir: string;

  beforeAll(() => {
    emptyGitTemplate = fs.mkdtempSync(path.join(os.tmpdir(), 'git-template-'));
  });

  afterAll(() => {
    if (fs.pathExistsSync(emptyGitTemplate)) fs.removeSync(emptyGitTemplate);
    fs.removeSync(path.join(__dirname, '..', '..', '..', '.thonnas', 'tmp', 'test-workspaces', 'rollback-repos'));
  });

  beforeEach(() => {
    // Use workspace temp dir so sandbox allows writes (os.tmpdir() may be outside workspace)
    const workspaceTmp = path.join(__dirname, '..', '..', '..', '.thonnas', 'tmp', 'test-workspaces', 'rollback-repos');
    fs.ensureDirSync(workspaceTmp);
    repoDir = fs.mkdtempSync(path.join(workspaceTmp, 'rollback-'));
    runGit(repoDir, 'init', { env: { GIT_TEMPLATE_DIR: emptyGitTemplate } });
    runGit(repoDir, 'config user.email "test@example.com"');
    runGit(repoDir, 'config user.name "Test User"');
    fs.writeFileSync(path.join(repoDir, 'base.txt'), 'hello\n');
    runGit(repoDir, 'add base.txt');
    runGit(repoDir, 'commit -m "init"');
  });

  afterEach(async () => {
    await fs.remove(repoDir);
  });

  it('drops stash when only CLI files are involved', async () => {
    fs.writeFileSync(path.join(repoDir, 'base.txt'), 'changed by cli\n');

    const strategy = new RollbackStrategy({
      projectRoot: repoDir,
      cliModifiedFiles: new Set(['base.txt']),
    });

    const result = await strategy.execute('test-cli');
    expect(result.stashKept).toBe(false);

    const content = fs.readFileSync(path.join(repoDir, 'base.txt'), 'utf-8');
    expect(content.trim()).toBe('hello'); // restored to committed state
  });

  it('restores concurrent files while dropping CLI edits', async () => {
    fs.writeFileSync(path.join(repoDir, 'base.txt'), 'changed by cli\n');
    fs.writeFileSync(path.join(repoDir, 'notes.md'), 'user note\n');

    const strategy = new RollbackStrategy({
      projectRoot: repoDir,
      cliModifiedFiles: new Set(['base.txt']),
    });

    const result = await strategy.execute('test-concurrent');
    expect(result.preservedFiles).toContain('notes.md');

    const cliContent = fs.readFileSync(path.join(repoDir, 'base.txt'), 'utf-8');
    const userContent = fs.readFileSync(path.join(repoDir, 'notes.md'), 'utf-8');
    expect(cliContent.trim()).toBe('hello');
    expect(userContent.trim()).toBe('user note');
  });

  it('restores staged files while preserving staged state', async () => {
    fs.writeFileSync(path.join(repoDir, 'base.txt'), 'changed by cli\n');
    fs.writeFileSync(path.join(repoDir, 'staged.txt'), 'staged content\n');
    runGit(repoDir, 'add staged.txt');

    const strategy = new RollbackStrategy({
      projectRoot: repoDir,
      cliModifiedFiles: new Set(['base.txt']),
    });

    await strategy.execute('test-staged');

    const stagedNames = execSync('git diff --cached --name-only', {
      cwd: repoDir,
      encoding: 'utf8',
      stdio: 'pipe',
    })
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    expect(stagedNames).toContain('staged.txt');
  });
});


