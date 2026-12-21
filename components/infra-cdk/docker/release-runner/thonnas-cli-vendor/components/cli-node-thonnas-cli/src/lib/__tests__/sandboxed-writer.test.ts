/// <reference types="jest" />
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { SafeSandboxedWriter } from '../sandboxed-writer';

describe('SafeSandboxedWriter', () => {
  let sandboxRoot: string;

  beforeEach(async () => {
    sandboxRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sandbox-writer-test-'));
  });

  afterEach(async () => {
    if (sandboxRoot && await fs.pathExists(sandboxRoot)) {
      await fs.remove(sandboxRoot);
    }
  });

  it('writes files within sandbox and creates directories automatically', async () => {
    const writer = new SafeSandboxedWriter(sandboxRoot);
    const relativePath = 'nested/dir/file.txt';

    await writer.writeFile(relativePath, 'sandbox content');

    const absolutePath = path.join(sandboxRoot, relativePath);
    expect(await fs.pathExists(absolutePath)).toBe(true);
    const content = await fs.readFile(absolutePath, 'utf-8');
    expect(content).toBe('sandbox content');
  });

  it('prevents directory traversal attempts', async () => {
    const writer = new SafeSandboxedWriter(sandboxRoot);
    await expect(writer.writeFile('../escape.txt', 'oops')).rejects.toThrow(/escapes sandbox/);
  });

  it('rejects absolute paths', async () => {
    const writer = new SafeSandboxedWriter(sandboxRoot);
    const absoluteTarget = path.join(sandboxRoot, 'absolute.txt');
    await expect(writer.writeFile(absoluteTarget, 'nope')).rejects.toThrow(/relative paths/);
  });
});


