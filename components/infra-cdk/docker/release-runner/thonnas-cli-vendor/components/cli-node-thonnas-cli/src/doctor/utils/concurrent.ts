/**
 * Concurrent Execution Utilities
 * 
 * Provides controlled parallel execution for doctor checks.
 */

/**
 * Simple concurrency limiter
 * Runs tasks in parallel with a maximum concurrency limit.
 */
class ConcurrencyLimiter {
  private running = 0;
  private queue: (() => void)[] = [];

  constructor(private readonly limit: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    // Wait if at limit
    if (this.running >= this.limit) {
      await new Promise<void>(resolve => {
        this.queue.push(resolve);
      });
    }

    this.running++;

    try {
      return await task();
    } finally {
      this.running--;
      const next = this.queue.shift();
      if (next) {
        next();
      }
    }
  }
}

/**
 * Run tasks in parallel with a concurrency limit
 * 
 * @param items - Items to process
 * @param runner - Function to run for each item
 * @param limit - Maximum concurrent tasks (default: 4)
 * @returns Array of results in the same order as items
 */
export async function runConcurrent<T, R>(
  items: T[],
  runner: (item: T) => Promise<R>,
  limit: number = 4,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }

  const limiter = new ConcurrencyLimiter(limit);
  const promises = items.map(item => limiter.run(() => runner(item)));
  return Promise.all(promises);
}

/**
 * Execute a shell command with a timeout
 * 
 * @param command - Command to execute
 * @param timeoutMs - Timeout in milliseconds
 * @returns Command output (stdout and stderr combined)
 */
export async function execWithTimeout(
  command: string,
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  const { exec } = await import('child_process');
  const { promisify } = await import('util');
  const execAsync = promisify(exec);

  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      reject(new Error(`Command timed out after ${timeoutMs}ms: ${command}`));
    }, timeoutMs);

    execAsync(command, { 
      timeout: timeoutMs,
      windowsHide: true,
      // Use shell on Windows for better command compatibility
      shell: process.platform === 'win32' ? 'cmd.exe' : '/bin/bash',
    })
      .then(result => {
        clearTimeout(timeoutId);
        resolve(result);
      })
      .catch(error => {
        clearTimeout(timeoutId);
        // Preserve original error but add more context
        if (error.killed) {
          reject(new Error(`Command timed out: ${command}`));
        } else {
          reject(error);
        }
      });
  });
}

