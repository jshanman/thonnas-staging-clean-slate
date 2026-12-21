/**
 * Sandboxed file writer for patch merge staging.
 * Writers can ONLY write within the sandbox directory.
 */

import * as path from 'path';
import * as fs from 'fs-extra';

export interface SandboxedFileWriter {
  /**
   * Write a file within the sandbox
   * @throws Error if path tries to escape sandbox
   */
  writeFile(relativePath: string, content: string): Promise<void>;

  /**
   * Get the sandbox directory path (for reference)
   */
  getWorkingDirectory(): string;
}

/**
 * Safe implementation of sandboxed file writer
 */
export class SafeSandboxedWriter implements SandboxedFileWriter {
  private readonly sandboxRoot: string;
  private readonly sandboxPrefix: string;

  constructor(sandboxRoot: string) {
    this.sandboxRoot = path.resolve(sandboxRoot);
    this.sandboxPrefix = this.sandboxRoot.endsWith(path.sep)
      ? this.sandboxRoot
      : this.sandboxRoot + path.sep;
  }

  async writeFile(relativePath: string, content: string): Promise<void> {
    try {
      const targetPath = this.resolvePath(relativePath);
      await fs.ensureDir(path.dirname(targetPath));
      await fs.writeFile(targetPath, content, 'utf-8');
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Sandbox write failed (${relativePath}): ${reason}`);
    }
  }

  getWorkingDirectory(): string {
    return this.sandboxRoot;
  }

  resolvePath(relativePath: string): string {
    const normalizedPath = this.normalizeRelativePath(relativePath);
    const joined = path.join(this.sandboxRoot, normalizedPath);
    const resolved = path.resolve(joined);

    if (!(resolved === this.sandboxRoot || resolved.startsWith(this.sandboxPrefix))) {
      throw new Error(`Security violation: Path escapes sandbox: ${relativePath}`);
    }

    return resolved;
  }

  private normalizeRelativePath(relativePath: string): string {
    if (!relativePath || !relativePath.trim()) {
      throw new Error('Sandbox writes require a non-empty relative path');
    }
    if (path.isAbsolute(relativePath)) {
      throw new Error(`Sandbox writes must use relative paths: ${relativePath}`);
    }

    const normalized = relativePath.replace(/\\/g, '/');
    if (normalized.includes('..')) {
      return normalized;
    }
    return normalized;
  }
}

