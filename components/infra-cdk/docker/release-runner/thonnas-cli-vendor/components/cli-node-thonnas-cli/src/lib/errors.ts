/**
 * Custom error types for Thonnas CLI
 */

/**
 * Base error class for all Thonnas CLI errors
 */
export class ThonnasError extends Error {
  public readonly exitCode: number;

  constructor(message: string, exitCode: number = 1) {
    super(message);
    this.name = this.constructor.name;
    this.exitCode = exitCode;
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Thrown when operation requires a git repository but none is found
 */
export class NotAGitRepositoryError extends ThonnasError {
  constructor(directory?: string) {
    const message = directory
      ? `Not a git repository: ${directory}\n\n` +
        `This command requires a git repository.\n` +
        `Initialize one with: git init`
      : `Not a git repository\n\n` +
        `This command requires a git repository.\n` +
        `Initialize one with: git init`;
    super(message, 1);
  }
}

/**
 * Thrown when operation requires a clean working directory
 */
export class DirtyWorkingDirectoryError extends ThonnasError {
  public readonly uncommittedFiles: string[];

  constructor(uncommittedFiles: string[]) {
    const fileList = uncommittedFiles
      .slice(0, 10)
      .map((f) => `  - ${f}`)
      .join('\n');
    const additional =
      uncommittedFiles.length > 10
        ? `\n  ... and ${uncommittedFiles.length - 10} more files`
        : '';

    const message =
      `Working directory has uncommitted changes:\n\n` +
      `${fileList}${additional}\n\n` +
      `Please commit or stash your changes before running this command:\n` +
      `  git add -A && git commit -m "Your commit message"\n` +
      `  or\n` +
      `  git stash`;

    super(message, 1);
    this.uncommittedFiles = uncommittedFiles;
  }
}

/**
 * Thrown when lock file exists and another operation is in progress
 */
export class LockExistsError extends ThonnasError {
  public readonly lockInfo: {
    pid: number;
    command: string;
    started_at: string;
  };

  constructor(lockInfo: { pid: number; command: string; started_at: string }) {
    const message =
      `Another thonnas operation is already in progress:\n\n` +
      `  Command: ${lockInfo.command}\n` +
      `  PID: ${lockInfo.pid}\n` +
      `  Started: ${lockInfo.started_at}\n\n` +
      `Please wait for it to complete, or if the process is stuck:\n` +
      `  1. Kill the process: kill ${lockInfo.pid} (Unix) or taskkill /PID ${lockInfo.pid} /F (Windows)\n` +
      `  2. Remove the lock file: rm .thonnas/.lock`;

    super(message, 1);
    this.lockInfo = lockInfo;
  }
}

/**
 * Thrown when Node.js version is not supported
 */
export class UnsupportedNodeVersionError extends ThonnasError {
  constructor(currentVersion: string, requiredVersion: string) {
    const message =
      `Unsupported Node.js version: ${currentVersion}\n\n` +
      `Thonnas CLI requires Node.js ${requiredVersion} or higher.\n` +
      `Please upgrade Node.js: https://nodejs.org/`;

    super(message, 1);
  }
}

/**
 * Thrown when rollback operation fails
 */
export class RollbackFailureError extends ThonnasError {
  constructor(reason: string, originalError?: Error) {
    const message =
      `Failed to rollback changes: ${reason}\n\n` +
      `Your working directory may be in an inconsistent state.\n` +
      `Please review the changes manually:\n` +
      `  git status\n` +
      `  git diff\n\n` +
      (originalError ? `Original error: ${originalError.message}` : '');

    super(message, 1);
  }
}

/**
 * Thrown when user aborts a rollback operation
 */
export class RollbackAbortedError extends ThonnasError {
  constructor() {
    const message =
      `Rollback aborted by user.\n\n` +
      `Your working directory may contain partial changes.\n` +
      `Please review and clean up manually:\n` +
      `  git status\n` +
      `  git diff`;

    super(message, 1);
  }
}

/**
 * Thrown when command is run outside the project root
 */
export class NotInProjectRootError extends ThonnasError {
  constructor() {
    const message =
      `Not in project root directory.\n\n` +
      `This command must be run from the root of your project\n` +
      `(the directory containing thonnas-package.json)`;

    super(message, 1);
  }
}

/**
 * Thrown when .thonnas directory is not initialized
 */
export class NotInitializedError extends ThonnasError {
  constructor() {
    const message =
      `Project not initialized.\n\n` +
      `Run 'thonnas init' to initialize this project.`;

    super(message, 1);
  }
}

/**
 * Thrown when a command requires a bootstrapped AI provider but none is ready
 */
export class AiNotReadyError extends ThonnasError {
  constructor() {
    const message =
      `AI provider is not ready for this project.\n\n` +
      `This command needs an AI provider that has been bootstrapped during init.\n` +
      `Run 'thonnas init' to select and set up an AI provider, then try again.`;

    super(message, 1);
  }
}


/** Why a previous-release baseline could not be resolved. */
export type BaselineUnresolvedReason =
  | 'git-unavailable'
  | 'not-git'
  | 'shallow'
  | 'invalid-version'
  | 'no-previous-tag'
  | 'tag-unreachable'
  | 'version-mismatch'
  | 'ref-not-found'
  | 'ref-no-version'
  | 'package-not-at-baseline';

/** Exit code for an unresolved baseline (2 is reserved for ModeError). */
export const BASELINE_UNRESOLVED_EXIT_CODE = 3;

/**
 * @intent Signal that auto-detecting the previous release failed, with cause and fix
 * Thrown by prev-baseline; distinguishable from other build failures by exit code 3.
 */
// @usecase ModuleBuild@1.0.0
export class BaselineUnresolvedError extends ThonnasError {
  public readonly reason: BaselineUnresolvedReason;

  constructor(reason: BaselineUnresolvedReason, message: string) {
    super(message, BASELINE_UNRESOLVED_EXIT_CODE);
    this.reason = reason;
  }

  /** @intent Append the supported ways around an unresolved baseline to every message */
  private static escapeHatches(): string {
    return (
      `Alternatives:\n` +
      `  --no-update-set          build the create-all set only (e.g. a first release)\n` +
      `  --prev-ref <version|ref> diff against a release version or any git ref\n` +
      `  --prev-version <path>    diff against a previous checkout you provide`
    );
  }

  static gitUnavailable(detail: string): BaselineUnresolvedError {
    return new BaselineUnresolvedError(
      'git-unavailable',
      `Cannot determine the previous release: ${detail}\n\n` +
        `Install git 2.24 or newer and make sure it is on PATH.\n\n${BaselineUnresolvedError.escapeHatches()}`,
    );
  }

  static notGit(directory: string): BaselineUnresolvedError {
    return new BaselineUnresolvedError(
      'not-git',
      `Cannot determine the previous release: ${directory} is not inside a git repository.\n\n` +
        `Run the build from a git checkout that has release tags.\n\n${BaselineUnresolvedError.escapeHatches()}`,
    );
  }

  static shallow(directory: string): BaselineUnresolvedError {
    return new BaselineUnresolvedError(
      'shallow',
      `Cannot determine the previous release: the repository at ${directory} is a shallow clone, so release tags may be missing.\n\n` +
        `Fetch the full history and tags (git fetch --unshallow --tags).\n\n${BaselineUnresolvedError.escapeHatches()}`,
    );
  }

  static invalidVersion(version: string): BaselineUnresolvedError {
    return new BaselineUnresolvedError(
      'invalid-version',
      `Cannot determine the previous release: the version being built ("${version}") is not valid semver.\n\n` +
        BaselineUnresolvedError.escapeHatches(),
    );
  }

  static noPreviousTag(version: string): BaselineUnresolvedError {
    return new BaselineUnresolvedError(
      'no-previous-tag',
      `Cannot determine the previous release: no release tag below version ${version} was found.\n\n` +
        `If this is the first release, build with --no-update-set.\n` +
        `Otherwise your clone may be missing tags (CI creates them on origin): run  git fetch --tags\n\n` +
        BaselineUnresolvedError.escapeHatches(),
    );
  }

  static tagUnreachable(tag: string, commit: string): BaselineUnresolvedError {
    return new BaselineUnresolvedError(
      'tag-unreachable',
      `Release tag "${tag}" points at ${commit.slice(0, 12)}, which is not reachable from HEAD.\n\n` +
        `Check out the branch the release was made from, or fix the tag.\n` +
        `If this is your release branch, it may have diverged from the remote (CI adds tagged version-bump commits): pull or rebase it, then build again.\n\n${BaselineUnresolvedError.escapeHatches()}`,
    );
  }

  /** @intent Report an explicit --prev-ref that matched nothing, naming every lookup tried */
  static refNotFound(value: string, tried: string[]): BaselineUnresolvedError {
    return new BaselineUnresolvedError(
      'ref-not-found',
      `Cannot use --prev-ref "${value}": nothing matched.\n` +
        `Looked up:\n${tried.map((t) => `  - ${t}`).join('\n')}\n\n` +
        `Check the spelling, or fetch missing tags: git fetch --tags\n\n${BaselineUnresolvedError.escapeHatches()}`,
    );
  }

  /** @intent Report a --prev-ref whose tree has no usable thonnas-package.json version */
  static refNoVersion(value: string, commit: string, found: string): BaselineUnresolvedError {
    return new BaselineUnresolvedError(
      'ref-no-version',
      `--prev-ref "${value}" (${commit.slice(0, 12)}) has no valid version in thonnas-package.json (found: ${found}).

` +
        `Pick a ref where this package exists with a semver version.

${BaselineUnresolvedError.escapeHatches()}`,
    );
  }

  /** @intent Report a baseline commit that predates (or lacks) the package folder being built */
  static packageNotAtBaseline(label: string, commit: string, subpath: string): BaselineUnresolvedError {
    return new BaselineUnresolvedError(
      'package-not-at-baseline',
      `${label} (${commit.slice(0, 12)}) does not contain "${subpath}", so there is nothing to diff against.\n\n` +
        `The package folder may not have existed yet, or may have moved, at that point.\n` +
        `Pick a later release with --prev-ref, or build with --no-update-set if this is the first release of the package.\n\n` +
        BaselineUnresolvedError.escapeHatches(),
    );
  }

  static versionMismatch(tag: string, tagVersion: string, snapshotVersion: string): BaselineUnresolvedError {
    return new BaselineUnresolvedError(
      'version-mismatch',
      `Release tag "${tag}" says version ${tagVersion}, but thonnas-package.json at that commit says ${snapshotVersion}.\n\n` +
        `The tag may be moved or mis-pointed. Fix the tag, or pick the baseline yourself.\n\n` +
        BaselineUnresolvedError.escapeHatches(),
    );
  }
}

/** Exit code for a registry lock that could not be acquired (FEAT-016). */
export const INSTANCE_LOCK_EXIT_CODE = 10;
/** Exit code for an unreadable, newer or unwritable instance registry (FEAT-016). */
export const INSTANCE_REGISTRY_EXIT_CODE = 11;

/**
 * Thrown when the machine-wide instance registry lock stays held by a live process
 * @usecase LocalInstanceIsolation
 */
export class InstanceLockError extends ThonnasError {
  public readonly lockPath: string;
  public readonly holder?: { pid: number; started_at?: string };

  // @intent Name the holder so the user knows which process to wait for or stop
  constructor(lockPath: string, holder?: { pid: number; started_at?: string }) {
    const who = holder ? ` (held by PID ${holder.pid}${holder.started_at ? ` since ${holder.started_at}` : ''})` : '';
    super(
      `Another thonnas process is updating the local instance registry${who}.\n` +
        `Wait for it to finish and try again. If the process is gone, remove the lock file: ${lockPath}`,
      INSTANCE_LOCK_EXIT_CODE,
    );
    this.lockPath = lockPath;
    this.holder = holder;
  }
}

/**
 * Thrown when the instance registry cannot be read, understood or written
 * @usecase LocalInstanceIsolation
 */
export class InstanceRegistryError extends ThonnasError {
  public readonly registryPath: string;

  // @intent Point at the file and keep it untouched so nothing is silently reset
  constructor(registryPath: string, reason: string) {
    super(
      `The local instance registry ${registryPath} ${reason}.\n` +
        `The file was left unchanged. Fix or move it (a copy of the previous version is kept next to it as .bak), then retry.`,
      INSTANCE_REGISTRY_EXIT_CODE,
    );
    this.registryPath = registryPath;
  }
}

/** Exit code when no free host port could be allocated within the configured range (FEAT-016). */
export const PORT_RANGE_EXHAUSTED_EXIT_CODE = 12;

/**
 * Thrown when host ports cannot be allocated for an instance: the range is used up, or the probe
 * limits (candidates per key, total time) ran out before every key had a port
 * @usecase LocalInstanceIsolation
 */
export class PortRangeExhaustedError extends ThonnasError {
  public readonly unplaced: string[];
  public readonly range: string;

  // @intent List every key that has no port and say which setting widens the search
  constructor(unplaced: string[], range: string, detail: string) {
    super(
      `Could not allocate a free host port for: ${unplaced.join(', ')}.\n` +
        `${detail}\n` +
        `Widen the range with THONNAS_PORT_RANGE=<start>-<end> (current: ${range}) or stop another instance, then retry.`,
      PORT_RANGE_EXHAUSTED_EXIT_CODE,
    );
    this.unplaced = unplaced;
    this.range = range;
  }
}

