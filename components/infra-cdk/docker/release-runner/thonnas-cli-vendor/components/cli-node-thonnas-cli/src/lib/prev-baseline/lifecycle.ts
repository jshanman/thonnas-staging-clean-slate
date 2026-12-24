/**
 * Baseline lifecycle: decide (read-only), materialize, and release.
 *
 * Two steps so a build can fail fast before doing expensive work:
 *   resolveBaseline()  - read-only git queries; creates nothing; throws BaselineUnresolvedError
 *   acquire()          - creates the snapshot just before the first consumer needs it
 *
 * Layout of an owned snapshot (the marker lives OUTSIDE `tree/` so it never appears as a file
 * of the previous version in the diff):
 *   <root>/.thonnas/tmp/prev-baseline/<name>-<version>-<pid>-<rand>/
 *       baseline.marker.json
 *       tree/            <- handed to the build as the previous-version tree
 */

import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as semver from 'semver';
import { BaselineUnresolvedError } from '../errors';
import { Logger } from '../logger';
import { readThonnasPackageVersion } from '../patch-diff';
import { findThonnasProjectRoot } from '../thonnas-project-root';
import { GitCommandError, runGit } from './git-exec';
import { resolveExplicitRef } from './ref-resolver';
import {
  BASELINE_MARKER_FILE,
  BASELINE_TMP_SUBDIR,
  BASELINE_TREE_DIR,
  createSnapshot,
  removeIfEmpty,
  removeOwned,
} from './snapshot';
import { sweepStaleBaselines } from './sweep';
import { resolvePreviousTag } from './tag-resolver';
import type { BaselineHandle, BaselineMarker, BaselinePlan, BaselineRequest } from './types';

export { BASELINE_TMP_SUBDIR, BASELINE_MARKER_FILE, BASELINE_TREE_DIR };

/**
 * @intent Decide the baseline with read-only queries; creates nothing
 * @throws BaselineUnresolvedError when the baseline cannot be resolved safely
 */
export async function resolveBaseline(req: BaselineRequest): Promise<BaselinePlan> {
  if (req.noUpdateSet) return { source: 'none' };
  if (req.prevVersionPath) return { source: 'path', path: path.resolve(req.prevVersionPath) };
  if (req.prevRef !== undefined) {
    return resolveExplicitRef(req.buildRoot, req.prevRef, {
      packageName: req.packageName,
      unscopedName: req.unscopedName,
    });
  }
  const plan = await resolvePreviousTag(req.buildRoot, req.currentVersion, {
    packageName: req.packageName,
    unscopedName: req.unscopedName,
  });

  // @intent Surface a likely-stale baseline: a clone with old tags still resolves to an old tag
  if (plan.untaggedBetween.length > 0 && !req.quiet) {
    const shown = plan.untaggedBetween.slice(0, 5).join(', ');
    const more = plan.untaggedBetween.length > 5 ? ` (+${plan.untaggedBetween.length - 5} more)` : '';
    Logger.warn(
      `Baseline tag ${plan.tag} may be stale: version(s) ${shown}${more} are committed after it but have no release tag.\n` +
        `  If your clone is missing tags, run "git fetch --tags" and build again, or pass --prev-ref <tag> to choose the baseline yourself.\n` +
        `  Otherwise the update set will be built against ${plan.version}.\n` +
        `  If those versions were never published, this is expected.`,
    );
  }
  return plan;
}

/** @intent Make a name safe for a directory segment on every platform */
function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_');
}

/** @intent Warn (never fail) when the temp root is not git-ignored, so it cannot dirty the tree */
async function warnIfNotIgnored(base: string, target: string, quiet: boolean | undefined): Promise<void> {
  try {
    await runGit(['check-ignore', '-q', '--', target], { cwd: base });
  } catch (e) {
    if (e instanceof GitCommandError && e.exitCode === 1 && !quiet) {
      Logger.warn(
        `${path.relative(base, target) || target} is not git-ignored; add ".thonnas/tmp/" to .gitignore so baselines never dirty the working tree.`,
      );
    }
    // Any other failure (not a repo, git missing) is not worth failing a build over.
  }
}

/**
 * @intent Turn a plan into a handle, creating an owned snapshot for tag and ref sources
 * @throws BaselineUnresolvedError when the snapshot's version is unusable (tag: or disagrees with the tag)
 */
export async function acquire(plan: BaselinePlan, req: BaselineRequest): Promise<BaselineHandle> {
  if (plan.source === 'none') {
    return { source: 'none', owned: false, release: async () => undefined };
  }
  if (plan.source === 'path') {
    return { source: 'path', path: plan.path, owned: false, release: async () => undefined };
  }
  return materialize(plan, req);
}

/**
 * @intent Snapshot a tag or ref plan; tags must match their version, refs only warn on mismatch
 * Shared by both sources so directory layout, marker and cleanup-on-failure cannot drift apart.
 */
async function materialize(
  plan: Extract<BaselinePlan, { source: 'tag' | 'ref' }>,
  req: BaselineRequest,
): Promise<BaselineHandle> {
  const base = findThonnasProjectRoot(req.buildRoot);
  const tmpRoot = path.join(base, BASELINE_TMP_SUBDIR);

  // @intent Clear baselines left by earlier runs; a failed sweep must never fail the build
  try {
    await sweepStaleBaselines(tmpRoot, { quiet: req.quiet });
  } catch (e) {
    if (!req.quiet) Logger.warn(`Could not sweep stale baselines: ${(e as Error).message}`);
  }

  const label = plan.source === 'tag' ? plan.version : (plan.tagVersion ?? plan.ref).slice(0, 40);
  const id = `${safeSegment(req.unscopedName)}-${safeSegment(label)}-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const ownerDir = path.join(tmpRoot, id);
  const treeDir = path.join(ownerDir, BASELINE_TREE_DIR);

  await fs.ensureDir(ownerDir);
  const marker: BaselineMarker = {
    schema: 1,
    pid: process.pid,
    createdAt: new Date().toISOString(),
    packageName: req.packageName,
    version: label,
    commit: plan.commit,
  };
  await fs.writeJson(path.join(ownerDir, BASELINE_MARKER_FILE), marker);
  await warnIfNotIgnored(base, tmpRoot, req.quiet);

  if (!req.quiet) Logger.info(`Creating previous-release baseline snapshot (${plan.commit.slice(0, 7)}) at ${treeDir}`);

  let version: string;
  try {
    await createSnapshot({ commit: plan.commit, subpath: plan.subpath, destDir: treeDir, cwd: req.buildRoot });

    const snapshotVersion = await readThonnasPackageVersion(treeDir);
    const usable = snapshotVersion && semver.valid(snapshotVersion) ? snapshotVersion : null;
    if (plan.source === 'tag') {
      // @intent Guard against a moved or mis-pointed tag: the tree must really be that version
      if (!usable || !semver.eq(usable, plan.version)) {
        throw BaselineUnresolvedError.versionMismatch(plan.tag, plan.version, snapshotVersion ?? '(missing)');
      }
      version = plan.version;
    } else {
      if (!usable) {
        throw BaselineUnresolvedError.refNoVersion(plan.ref, plan.commit, snapshotVersion ?? '(missing)');
      }
      version = usable;
      if (!req.quiet) {
        if (plan.tagVersion && !semver.eq(usable, plan.tagVersion)) {
          Logger.warn(
            `Tag ${plan.tag} says version ${plan.tagVersion}, but thonnas-package.json at that commit says ${usable}; using ${usable}.`,
          );
        }
        if (semver.valid(req.currentVersion) && semver.gte(usable, req.currentVersion)) {
          Logger.warn(`Baseline version ${usable} is not lower than the version being built (${req.currentVersion}).`);
        }
      }
    }
  } catch (e) {
    await fs.remove(ownerDir).catch(() => undefined);
    await removeIfEmpty(tmpRoot);
    throw e;
  }

  const tag = plan.tag;
  if (!req.quiet) {
    const via = tag ? `tag ${tag}` : `ref ${plan.source === 'ref' ? plan.ref : ''}`;
    Logger.info(`Baseline: ${version} (${via} @ ${plan.commit.slice(0, 7)}) at ${treeDir}`);
  }

  return {
    path: treeDir,
    version,
    source: plan.source,
    tag,
    commit: plan.commit,
    owned: true,
    ownerDir,
    release: async (success: boolean) => {
      if (!success) return;
      await removeOwned(ownerDir, tmpRoot);
      if (!req.quiet) Logger.info('Removed previous-release baseline');
    },
  };
}

