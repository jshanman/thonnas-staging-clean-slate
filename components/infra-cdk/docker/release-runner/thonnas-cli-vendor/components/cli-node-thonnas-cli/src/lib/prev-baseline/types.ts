/**
 * Types for the previous-release baseline: what a build diffs its update set against.
 */

export type BaselineKind = 'module' | 'component' | 'lib';

/** @intent Describe how a build wants its baseline chosen */
export interface BaselineRequest {
  kind: BaselineKind;
  /** Directory being built; its repo history supplies the previous release. */
  buildRoot: string;
  /** Package name (e.g. `@thonnas/tm-user`), used for scoped tag names. */
  packageName: string;
  /** Short name (e.g. `tm-user`), used for `<name>-X` tag names and directory names. */
  unscopedName: string;
  /** Version being built; the baseline is the highest release tag strictly below it. */
  currentVersion: string;
  /** `--prev-version <path>`: use this tree as-is (never deleted). */
  prevVersionPath?: string;
  /** `--prev-ref <version|git-ref>`: a release version (looked up as a tag) or any git ref. */
  prevRef?: string;
  /** `--no-update-set`: build the create-all set only. */
  noUpdateSet?: boolean;
  quiet?: boolean;
}

/** @intent Name the inputs that map a git tag onto a package version */
export interface TagContext {
  packageName: string;
  unscopedName: string;
}

export interface ResolvedTag {
  tag: string;
  version: string;
}

/** Result of read-only resolution; nothing has been created yet. */
export type BaselinePlan =
  | { source: 'none' }
  | { source: 'path'; path: string }
  | {
      source: 'ref';
      /** The value the user passed to `--prev-ref`. */
      ref: string;
      commit: string;
      subpath: string;
      /** Set when the value was a version that matched a release tag. */
      tag?: string;
      tagVersion?: string;
    }
  | {
      source: 'tag';
      tag: string;
      version: string;
      /** Full commit id the tag points to. */
      commit: string;
      /** Path of the build root inside the repository ('' when it is the repo root). */
      subpath: string;
      /**
       * Versions committed after the tag but below the one being built that have no release tag.
       * Non-empty usually means the local clone is missing tags and the chosen baseline is stale.
       */
      untaggedBetween: string[];
    };

/** What a build consumes; `release` must be called exactly once. */
export interface BaselineHandle {
  /** Directory handed to the diff code; undefined when there is no update set. */
  path?: string;
  version?: string;
  source: 'tag' | 'ref' | 'path' | 'none';
  tag?: string;
  commit?: string;
  /** True only for snapshots this feature created. */
  owned: boolean;
  /** Directory holding the snapshot and its marker (owned snapshots only), for messages. */
  ownerDir?: string;
  /** success=true removes an owned snapshot; false keeps it. Never touches a user path. */
  release(success: boolean): Promise<void>;
}

/** Written beside an owned snapshot so later runs can recognise it. */
export interface BaselineMarker {
  schema: 1;
  pid: number;
  createdAt: string;
  packageName: string;
  version: string;
  commit: string;
}

