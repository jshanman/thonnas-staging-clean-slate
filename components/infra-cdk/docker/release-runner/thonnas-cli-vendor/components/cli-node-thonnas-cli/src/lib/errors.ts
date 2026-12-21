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


