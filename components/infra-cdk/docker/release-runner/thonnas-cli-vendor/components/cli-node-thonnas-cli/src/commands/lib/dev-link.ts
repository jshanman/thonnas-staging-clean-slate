/**
 * Lib dest-link — point .thonnas/libs/{key} at a git worktree of a local lib repo.
 * Works in project and workspace mode.
 */
import * as fs from 'fs-extra';
import * as path from 'path';
import { CommandBase } from '../../lib/command-base';
import { Logger } from '../../lib/logger';
import { OutputFormatter } from '../../lib/output-formatter';
import { GlobalOptions } from '../../lib/types';
import { findThonnasProjectRoot } from '../../lib/thonnas-project-root';
import { validateSourcePath } from '../../lib/dev-links-file';
import {
  createWorktree,
  isExistingWorktree,
  getTargetProjectSlug,
  getWorktreeName,
  getWorktreeBranchName,
  getWorktreePathAbsolute,
  getWorktreePathRelative,
  getWorktreeCurrentBranch,
  ensureSourceRepoClean,
  getGitRoot,
} from '../../lib/dev-link-worktree';
import { createDevLink } from '../../lib/dev-link-symlink';
import { loadLibDevLinks, setLibDevLinkEntry } from '../../lib/lib-dev-links-file';
import { getLibsDir } from '../../lib/thonnas-paths';
import { getLibInstallKey } from '../../lib/lib-installer';
import { setDidEmitJson } from '../../lib/cli-output-options';

export interface LibDevLinkOptions {
  lib?: string;
  name?: string;
  source?: string;
  list?: boolean;
  apply?: boolean;
}

export class LibDevLinkCommand extends CommandBase {
  private readonly destLinkOptions: LibDevLinkOptions;

  constructor(options: GlobalOptions, destLinkOptions: LibDevLinkOptions = {}) {
    super(options);
    this.destLinkOptions = destLinkOptions;
  }

  getCommandName(): string {
    return 'lib dest-link';
  }

  getTransactionId(): string {
    return `lib-dest-link-${Date.now()}`;
  }

  async execute(): Promise<void> {
    await this.runPreflightChecks({
      requiresCleanGit: false,
      requiresLock: false,
      checkNodeVersion: false,
      requiresGitRepo: false,
    });

    const repoRoot = path.resolve(
      this.options.projectRoot ? this.options.projectRoot : findThonnasProjectRoot(process.cwd()),
    );

    if (this.destLinkOptions.list && this.destLinkOptions.apply) {
      throw new Error('Cannot combine --list with --apply.');
    }
    const libKeyArg = this.normalizeLibKey(this.destLinkOptions.lib, this.destLinkOptions.name);
    if ((this.destLinkOptions.list || this.destLinkOptions.apply) && (libKeyArg || this.destLinkOptions.source)) {
      throw new Error('Cannot combine --list/--apply with --lib/--source.');
    }

    if (this.destLinkOptions.list) {
      await this.listLinks(repoRoot);
      return;
    }
    if (this.destLinkOptions.apply) {
      await this.applyLinks(repoRoot);
      return;
    }

    if (!libKeyArg) {
      throw new Error('Required option: --lib <key> (or --name <key>)');
    }
    if (!this.destLinkOptions.source) {
      throw new Error('Required option: --source <lib-repo-path>');
    }

    const sourceResolved = await validateSourcePath(repoRoot, this.destLinkOptions.source);
    const gitRoot = getGitRoot(sourceResolved);
    if (!gitRoot) {
      throw new Error(`Source is not inside a git repository: ${sourceResolved}`);
    }
    ensureSourceRepoClean(gitRoot);

    const packageRoot = await this.resolveLibPackageRoot(gitRoot, libKeyArg);
    const pkg = await fs.readJson(path.join(packageRoot, 'thonnas-package.json'));
    const installKey = getLibInstallKey(pkg);
    if (installKey !== libKeyArg) {
      throw new Error(
        `--lib ${libKeyArg} does not match package install key ${installKey} from ${packageRoot}`,
      );
    }

    const targetSlug = getTargetProjectSlug(repoRoot);
    const worktreeName = getWorktreeName(installKey, targetSlug);
    const branch = getWorktreeBranchName(installKey, targetSlug);
    const worktreeAbs = getWorktreePathAbsolute(repoRoot, worktreeName);
    const worktreeRel = getWorktreePathRelative(worktreeName);
    const packageRel = path.relative(gitRoot, packageRoot).replace(/\\/g, '/');

    let branchUsed = branch;
    const exists = await isExistingWorktree(worktreeAbs);
    if (!exists) {
      if (await fs.pathExists(worktreeAbs)) {
        throw new Error(`Path already exists and is not a git worktree: ${worktreeAbs}`);
      }
      await fs.ensureDir(path.dirname(worktreeAbs));
      createWorktree(gitRoot, worktreeAbs, branch);
      branchUsed = getWorktreeCurrentBranch(worktreeAbs);
    }

    const packageInWorktree = packageRel ? path.join(worktreeAbs, packageRel) : worktreeAbs;
    const linkPath = path.join(getLibsDir(repoRoot), installKey);
    if (await fs.pathExists(linkPath)) {
      await fs.remove(linkPath);
    }
    await createDevLink(linkPath, packageInWorktree);

    await setLibDevLinkEntry(repoRoot, installKey, {
      source: gitRoot,
      worktree_path: worktreeRel,
      branch: branchUsed,
      package_root: packageRel || '.',
      linked_path: path.relative(repoRoot, linkPath).replace(/\\/g, '/'),
    });

    if (this.options.json) {
      setDidEmitJson();
      console.log(
        JSON.stringify({
          ok: true,
          key: installKey,
          worktree_path: worktreeAbs,
          branch: branchUsed,
          linked_path: linkPath,
        }),
      );
      return;
    }
    if (!this.options.quiet) {
      OutputFormatter.success(`Lib dest-link created: ${installKey} → ${worktreeRel}`);
    }
  }

  private normalizeLibKey(lib?: string, name?: string): string | undefined {
    if (lib && name && lib !== name) {
      throw new Error(`--lib (${lib}) and --name (${name}) must match`);
    }
    const raw = lib || name;
    if (!raw) return undefined;
    if (raw.startsWith('@') && raw.includes('/')) {
      return raw.split('/').pop();
    }
    return raw;
  }

  // @intent Prefer a root lib manifest; never fall through a non-lib root package
  private async resolveLibPackageRoot(gitRoot: string, key: string): Promise<string> {
    const rootManifest = path.join(gitRoot, 'thonnas-package.json');
    if (await fs.pathExists(rootManifest)) {
      const pkg = await fs.readJson(rootManifest);
      if (pkg.thonnas?.package_type === 'lib') {
        return gitRoot;
      }
      throw new Error(
        `Repository root ${gitRoot} has thonnas-package.json that is not a lib (package_type=${pkg.thonnas?.package_type ?? 'missing'}).`,
      );
    }
    const siblingCandidate = path.join(gitRoot, key, 'thonnas-package.json');
    if (await fs.pathExists(siblingCandidate)) {
      const pkg = await fs.readJson(siblingCandidate);
      if (pkg.thonnas?.package_type === 'lib') {
        return path.dirname(siblingCandidate);
      }
    }
    const libsCandidate = path.join(gitRoot, 'libs', key, 'thonnas-package.json');
    if (await fs.pathExists(libsCandidate)) {
      const pkg = await fs.readJson(libsCandidate);
      if (pkg.thonnas?.package_type === 'lib') {
        return path.dirname(libsCandidate);
      }
    }
    const componentCandidate = path.join(gitRoot, 'components', key, 'thonnas-package.json');
    if (await fs.pathExists(componentCandidate)) {
      const pkg = await fs.readJson(componentCandidate);
      if (pkg.thonnas?.package_type === 'lib') {
        return path.dirname(componentCandidate);
      }
    }
    throw new Error(`Could not find a lib package for key ${key} under ${gitRoot}`);
  }

  private async listLinks(repoRoot: string): Promise<void> {
    const data = await loadLibDevLinks(repoRoot);
    const entries = Object.entries(data.lib_dev_links);
    if (this.options.json) {
      setDidEmitJson();
      console.log(JSON.stringify({ ok: true, links: data.lib_dev_links }));
      return;
    }
    if (entries.length === 0) {
      Logger.info('No lib dest-links recorded.');
      return;
    }
    for (const [key, entry] of entries) {
      const linkPath = path.join(repoRoot, entry.linked_path);
      const healthy = await fs.pathExists(linkPath);
      Logger.info(`${key}  source=${entry.source}  worktree=${entry.worktree_path}  healthy=${healthy}`);
    }
  }

  private async applyLinks(repoRoot: string): Promise<void> {
    const data = await loadLibDevLinks(repoRoot);
    const created: string[] = [];
    const failed: string[] = [];
    for (const [key, entry] of Object.entries(data.lib_dev_links)) {
      try {
        const worktreeAbs = path.resolve(repoRoot, entry.worktree_path);
        if (!(await isExistingWorktree(worktreeAbs))) {
          if (!entry.source) {
            throw new Error('missing source');
          }
          ensureSourceRepoClean(entry.source);
          const branch = getWorktreeBranchName(key, getTargetProjectSlug(repoRoot));
          createWorktree(entry.source, worktreeAbs, branch);
        }
        const packageInWorktree = path.join(worktreeAbs, entry.package_root || '.');
        const linkPath = path.join(getLibsDir(repoRoot), key);
        if (await fs.pathExists(linkPath)) {
          const stat = await fs.lstat(linkPath);
          if (!stat.isSymbolicLink()) {
            throw new Error(
              `Refusing to replace real directory ${linkPath}. Remove the published copy first.`,
            );
          }
          await fs.remove(linkPath);
        }
        await createDevLink(linkPath, packageInWorktree);
        created.push(key);
      } catch (error) {
        Logger.error(`Failed to apply dest-link ${key}: ${(error as Error).message}`);
        failed.push(key);
      }
    }
    if (this.options.json) {
      setDidEmitJson();
      console.log(JSON.stringify({ ok: failed.length === 0, created, failed }));
    } else if (!this.options.quiet) {
      OutputFormatter.success(`Applied ${created.length} lib dest-link(s)`);
    }
  }
}

