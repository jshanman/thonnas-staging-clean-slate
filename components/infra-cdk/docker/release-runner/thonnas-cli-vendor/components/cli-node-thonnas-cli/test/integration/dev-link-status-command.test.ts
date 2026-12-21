/**
 * Component Dev-Link Status Integration Tests
 *
 * Tests dev-link-status across git state scenarios using an isolated test workspace.
 * Does not modify the project's git repo.
 */

import { spawnSync } from 'child_process';
import * as fs from 'fs-extra';
import * as path from 'path';
import { TestWorkspace, getTestEmptyGitTemplateDir } from '../helpers/test-workspace';

jest.setTimeout(15000); // CLI spawn is slow; tests create real git worktrees

const CLI_ENTRY = path.join(__dirname, '../../src/bin/thonnas.ts');
const TS_NODE_REGISTER = path.join(__dirname, '../../node_modules/ts-node/register');
const COMPONENT = 'foo-component';
const TARGET_SLUG = 'my-project';
const WORKTREE_NAME = `${COMPONENT}-${TARGET_SLUG}`;
const WORKTREE_BRANCH = `worktree/${WORKTREE_NAME}`;

interface DevLinkWorkspace {
  root: string;
  target: string; // thonnas project root
  source: string; // source monorepo
  worktrees: string; // worktrees dir
  worktreePath: string; // full path to worktree
}

function getDevLinkPaths(root: string): DevLinkWorkspace {
  return {
    root,
    target: path.join(root, TARGET_SLUG),
    source: path.join(root, 'source'),
    worktrees: path.join(root, 'worktrees'),
    worktreePath: path.join(root, 'worktrees', WORKTREE_NAME),
  };
}

async function initSourceRepo(sourceDir: string, gitTemplateDir: string): Promise<void> {
  const { execSync } = await import('child_process');
  const env = { ...process.env, GIT_TEMPLATE_DIR: gitTemplateDir };

  await fs.mkdirp(path.join(sourceDir, 'components', COMPONENT));
  await fs.writeFile(path.join(sourceDir, 'components', COMPONENT, 'index.ts'), 'export {};\n', 'utf-8');

  execSync('git init', { cwd: sourceDir, stdio: 'pipe', env });
  execSync('git config user.email "test@example.com"', { cwd: sourceDir, stdio: 'pipe', env });
  execSync('git config user.name "Test User"', { cwd: sourceDir, stdio: 'pipe', env });
  execSync('git add .', { cwd: sourceDir, stdio: 'pipe' });
  execSync('git commit -m "Initial source"', { cwd: sourceDir, stdio: 'pipe' });
  execSync('git branch -M main', { cwd: sourceDir, stdio: 'pipe', env });
}

async function createWorktree(sourceDir: string, worktreePath: string, gitTemplateDir: string): Promise<void> {
  const { execSync } = await import('child_process');
  const env = { ...process.env, GIT_TEMPLATE_DIR: gitTemplateDir };

  await fs.mkdirp(path.dirname(worktreePath));
  execSync(`git worktree add -b "${WORKTREE_BRANCH}" "${worktreePath}"`, {
    cwd: sourceDir,
    stdio: 'pipe',
    env,
  });
}

async function initTargetProject(
  targetDir: string,
  ws: DevLinkWorkspace,
  devLinksEntry: Record<string, unknown>,
): Promise<void> {
  await fs.mkdirp(path.join(targetDir, '.thonnas'));
  await fs.mkdirp(path.join(targetDir, 'components'));

  await fs.writeJson(path.join(targetDir, 'thonnas-config.json'), {
    schema_version: '1.0',
    environments: { development: {} },
  });

  await fs.writeJson(path.join(targetDir, '.thonnas', 'dev-links.json'), {
    schema_version: '1.0',
    dev_links: devLinksEntry,
  });
}

function runDevLinkStatus(cwd: string, args: string[] = []): { output: string; exitCode: number } {
  const tsconfig = path.join(__dirname, '../../tsconfig.json');
  const result = spawnSync(
    'node',
    ['-r', TS_NODE_REGISTER, CLI_ENTRY, 'component', 'dev-link-status', ...args],
    {
      cwd,
      env: {
        ...process.env,
        THONNAS_MODE: 'workspace',
        TS_NODE_PROJECT: tsconfig,
        FORCE_COLOR: '0',
        GIT_CEILING_DIRECTORIES: path.dirname(cwd),
      },
      encoding: 'utf-8',
    },
  );
  return {
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
    exitCode: result.status ?? 0,
  };
}

function parseJsonOutput(output: string): {
  worktrees?: Array<Record<string, unknown>>;
  source_repo_dev_link_worktrees?: { matching_count?: number; dirty?: Array<Record<string, unknown>> };
} | null {
  const lines = output.trim().split('\n');
  for (const line of lines) {
    if (!line.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(line) as {
        data?: {
          worktrees?: Array<Record<string, unknown>>;
          source_repo_dev_link_worktrees?: { matching_count?: number; dirty?: Array<Record<string, unknown>> };
        };
        worktrees?: Array<Record<string, unknown>>;
        source_repo_dev_link_worktrees?: { matching_count?: number; dirty?: Array<Record<string, unknown>> };
      };
      return parsed.data ?? parsed;
    } catch {
      continue;
    }
  }
  return null;
}

describe('Component Dev-Link Status Integration', () => {
  let workspace: TestWorkspace;
  let ws: DevLinkWorkspace;
  let gitTemplateDir: string;

  beforeEach(async () => {
    gitTemplateDir = await getTestEmptyGitTemplateDir();
    workspace = await TestWorkspace.create({ withGit: false, prefix: 'dev-link-status' });
    ws = getDevLinkPaths(workspace.path);
  });

  afterEach(async () => {
    if (workspace) await workspace.cleanup();
  });

  describe('no worktree dev-links', () => {
    it('shows message when dev-links.json has no worktree entries', async () => {
      await initTargetProject(ws.target, ws, { 'other': '../other-path' });
      const { output } = runDevLinkStatus(ws.target);
      expect(output).toContain('No worktree dev-links');
    });

    it('outputs empty worktrees JSON when no worktree entries', async () => {
      await initTargetProject(ws.target, ws, {});
      const { output } = runDevLinkStatus(ws.target, ['--json']);
      const parsed = parseJsonOutput(output);
      expect(parsed).not.toBeNull();
      expect(parsed?.worktrees).toEqual([]);
      expect(parsed?.source_repo_dev_link_worktrees).toEqual({ matching_count: 0, dirty: [] });
    });
  });

  describe('missing worktree path', () => {
    it('reports worktree path missing when dir does not exist', async () => {
      await initTargetProject(ws.target, ws, {
        [COMPONENT]: {
          source: '../source',
          worktree: true,
          worktree_path: '../worktrees/not-existent',
          branch: 'worktree/not-existent',
        },
      });
      const { output } = runDevLinkStatus(ws.target);
      expect(output).toContain('worktree path missing');
    });
  });

  describe('clean worktree, up to date', () => {
    beforeEach(async () => {
      await initSourceRepo(ws.source, gitTemplateDir);
      await createWorktree(ws.source, ws.worktreePath, gitTemplateDir);
      await initTargetProject(ws.target, ws, {
        [COMPONENT]: {
          source: '../source',
          worktree: true,
          worktree_path: '../worktrees/' + WORKTREE_NAME,
          branch: WORKTREE_BRANCH,
          base_branch: 'main',
        },
      });
    });

    it('reports clean status and up to date with base', async () => {
      const { output } = runDevLinkStatus(ws.target);
      expect(output).toContain('clean');
      expect(output).toContain('up to date with main');
    });

    it('outputs correct JSON', async () => {
      const { output } = runDevLinkStatus(ws.target, ['--json']);
      const parsed = parseJsonOutput(output);
      expect(parsed?.worktrees).toHaveLength(1);
      expect(parsed?.worktrees![0]).toMatchObject({
        component: COMPONENT,
        git_status: 'clean',
        merge_status: 'up_to_date',
        commits_ahead: 0,
      });
    });
  });

  describe('unclean worktree (modified files)', () => {
    beforeEach(async () => {
      await initSourceRepo(ws.source, gitTemplateDir);
      await createWorktree(ws.source, ws.worktreePath, gitTemplateDir);
      await fs.writeFile(
        path.join(ws.worktreePath, 'components', COMPONENT, 'index.ts'),
        '// modified',
        'utf-8',
      );
      await initTargetProject(ws.target, ws, {
        [COMPONENT]: {
          source: '../source',
          worktree: true,
          worktree_path: '../worktrees/' + WORKTREE_NAME,
          branch: WORKTREE_BRANCH,
          base_branch: 'main',
        },
      });
    });

    it('reports unclean status with modified count', async () => {
      const { output } = runDevLinkStatus(ws.target);
      expect(output).toContain('unclean');
      expect(output).toContain('modified');
    });

    it('outputs git_status unclean in JSON', async () => {
      const { output } = runDevLinkStatus(ws.target, ['--json']);
      const parsed = parseJsonOutput(output);
      expect(parsed?.worktrees![0].git_status).toBe('unclean');
    });
  });

  describe('unclean worktree (untracked files)', () => {
    beforeEach(async () => {
      await initSourceRepo(ws.source, gitTemplateDir);
      await createWorktree(ws.source, ws.worktreePath, gitTemplateDir);
      await fs.writeFile(path.join(ws.worktreePath, 'components', COMPONENT, 'new-file.ts'), '', 'utf-8');
      await initTargetProject(ws.target, ws, {
        [COMPONENT]: {
          source: '../source',
          worktree: true,
          worktree_path: '../worktrees/' + WORKTREE_NAME,
          branch: WORKTREE_BRANCH,
          base_branch: 'main',
        },
      });
    });

    it('reports unclean status with untracked count', async () => {
      const { output } = runDevLinkStatus(ws.target);
      expect(output).toContain('unclean');
      expect(output).toContain('untracked');
    });
  });

  describe('worktree ahead of base (unmerged commits)', () => {
    beforeEach(async () => {
      await initSourceRepo(ws.source, gitTemplateDir);
      await createWorktree(ws.source, ws.worktreePath, gitTemplateDir);
      const { execSync } = await import('child_process');
      const worktreeFile = path.join(ws.worktreePath, 'components', COMPONENT, 'index.ts');
      await fs.writeFile(worktreeFile, '// commit 1', 'utf-8');
      execSync('git add .', { cwd: ws.worktreePath, stdio: 'pipe' });
      execSync('git commit -m "Worktree change 1"', { cwd: ws.worktreePath, stdio: 'pipe' });
      await fs.writeFile(worktreeFile, '// commit 2', 'utf-8');
      execSync('git add .', { cwd: ws.worktreePath, stdio: 'pipe' });
      execSync('git commit -m "Worktree change 2"', { cwd: ws.worktreePath, stdio: 'pipe' });

      await initTargetProject(ws.target, ws, {
        [COMPONENT]: {
          source: '../source',
          worktree: true,
          worktree_path: '../worktrees/' + WORKTREE_NAME,
          branch: WORKTREE_BRANCH,
          base_branch: 'main',
        },
      });
    });

    it('reports commits ahead of main', async () => {
      const { output } = runDevLinkStatus(ws.target);
      expect(output).toContain('ahead');
      expect(output).toMatch(/\d+ commit\(s\) ahead/);
    });

    it('outputs merge_status ahead and commits_ahead in JSON', async () => {
      const { output } = runDevLinkStatus(ws.target, ['--json']);
      const parsed = parseJsonOutput(output);
      expect(parsed?.worktrees![0].merge_status).toBe('ahead');
      expect((parsed?.worktrees![0].commits_ahead as number)).toBeGreaterThan(0);
    });
  });

  describe('--component filter', () => {
    beforeEach(async () => {
      await initSourceRepo(ws.source, gitTemplateDir);
      await createWorktree(ws.source, ws.worktreePath, gitTemplateDir);
      await initTargetProject(ws.target, ws, {
        [COMPONENT]: {
          source: '../source',
          worktree: true,
          worktree_path: '../worktrees/' + WORKTREE_NAME,
          branch: WORKTREE_BRANCH,
          base_branch: 'main',
        },
      });
    });

    it('filters to specified component', async () => {
      const { output } = runDevLinkStatus(ws.target, ['--component', COMPONENT]);
      expect(output).toContain(COMPONENT);
    });

    it('reports no worktree when filter does not match', async () => {
      const { output } = runDevLinkStatus(ws.target, ['--component', 'nonexistent']);
      expect(output).toContain('No worktree dev-link found');
    });
  });

  describe('--base override', () => {
    beforeEach(async () => {
      await initSourceRepo(ws.source, gitTemplateDir);
      const { execSync } = await import('child_process');
      execSync('git checkout -b dev', { cwd: ws.source, stdio: 'pipe' });
      execSync('git checkout main', { cwd: ws.source, stdio: 'pipe' });
      await createWorktree(ws.source, ws.worktreePath, gitTemplateDir);
      await initTargetProject(ws.target, ws, {
        [COMPONENT]: {
          source: '../source',
          worktree: true,
          worktree_path: '../worktrees/' + WORKTREE_NAME,
          branch: WORKTREE_BRANCH,
          base_branch: 'main',
        },
      });
    });

    it('uses --base when provided', async () => {
      const { output } = runDevLinkStatus(ws.target, ['--base', 'dev']);
      expect(output).toContain('dev');
    });
  });

  describe('source repo dev-link worktree scan (owning git checkout)', () => {
    const WT_BRANCH = 'worktree/integration-wt';

    async function initTargetAsGitRepoWithWorktree(): Promise<string> {
      await initTargetProject(ws.target, ws, {});
      const { execSync } = await import('child_process');
      const env = { ...process.env, GIT_TEMPLATE_DIR: gitTemplateDir };
      execSync('git init', { cwd: ws.target, stdio: 'pipe', env });
      execSync('git config user.email "test@example.com"', { cwd: ws.target, stdio: 'pipe', env });
      execSync('git config user.name "Test User"', { cwd: ws.target, stdio: 'pipe', env });
      await fs.writeFile(path.join(ws.target, 'README.md'), 'x\n', 'utf-8');
      execSync('git add .', { cwd: ws.target, stdio: 'pipe', env });
      execSync('git commit -m "init target"', { cwd: ws.target, stdio: 'pipe', env });
      execSync('git branch -M main', { cwd: ws.target, stdio: 'pipe', env });

      const worktreeAbs = path.join(ws.root, 'worktrees', 'integration-wt');
      await fs.mkdirp(path.dirname(worktreeAbs));
      execSync(`git worktree add -b "${WT_BRANCH}" "${worktreeAbs}"`, {
        cwd: ws.target,
        stdio: 'pipe',
        env,
      });
      return worktreeAbs;
    }

    it('lists dirty source-repo worktree in text output', async () => {
      const worktreeAbs = await initTargetAsGitRepoWithWorktree();
      await fs.writeFile(path.join(worktreeAbs, 'dirty-marker.txt'), 'y\n', 'utf-8');

      const { output } = runDevLinkStatus(ws.target);
      expect(output).toContain('No worktree dev-links');
      expect(output).toContain('Source repo dev-link worktrees');
      // git worktree list uses forward slashes in paths on Windows
      expect(output).toContain('worktrees/integration-wt');
      expect(output).toMatch(/untracked|modified/);
    });

    it('includes source_repo_dev_link_worktrees in JSON with dirty entry', async () => {
      const worktreeAbs = await initTargetAsGitRepoWithWorktree();
      await fs.writeFile(path.join(worktreeAbs, 'dirty-marker.txt'), 'y\n', 'utf-8');

      const { output } = runDevLinkStatus(ws.target, ['--json']);
      const parsed = parseJsonOutput(output);
      expect(parsed?.source_repo_dev_link_worktrees?.matching_count).toBe(1);
      expect(parsed?.source_repo_dev_link_worktrees?.dirty).toHaveLength(1);
      expect(parsed?.source_repo_dev_link_worktrees?.dirty?.[0]).toMatchObject({
        branch: WT_BRANCH,
      });
      expect(
        (parsed?.source_repo_dev_link_worktrees?.dirty?.[0] as { path?: string })?.path,
      ).toContain('integration-wt');
    });
  });

  describe('unknown merge target', () => {
    it('reports unknown when base branch does not exist', async () => {
      await initSourceRepo(ws.source, gitTemplateDir);
      await createWorktree(ws.source, ws.worktreePath, gitTemplateDir);
      await initTargetProject(ws.target, ws, {
        [COMPONENT]: {
          source: '../source',
          worktree: true,
          worktree_path: '../worktrees/' + WORKTREE_NAME,
          branch: WORKTREE_BRANCH,
          base_branch: 'nonexistent-branch',
        },
      });
      const { output } = runDevLinkStatus(ws.target);
      expect(output).toContain('unknown merge target');
    });
  });
});

