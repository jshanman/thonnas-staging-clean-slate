/**
 * Cross-platform "is this pid running" check, shared by lock files and the baseline sweep.
 */

/**
 * @intent Report whether a process exists; EPERM means it exists but is not ours
 * Caveat: pids are recycled (notably on Windows), so "alive" can be a different process.
 */
export function isProcessAlive(pid: number): boolean {
  try {
    // Signal 0 checks existence without sending a signal (works on Windows too).
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

