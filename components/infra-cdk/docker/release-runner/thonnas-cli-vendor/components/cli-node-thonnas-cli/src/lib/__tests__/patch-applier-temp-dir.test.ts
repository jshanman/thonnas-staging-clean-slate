/// <reference types="jest" />
/**
 * Each PatchApplier keeps its patch files in its own temp folder, so one run finishing cannot remove the files of another.
 */

import { describe, it, expect, afterEach } from '@jest/globals';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import { PatchApplier } from '../patch-applier';

const tempDirOf = (applier: PatchApplier): string => (applier as unknown as { tempDir: string }).tempDir;

describe('PatchApplier temp folder', () => {
  const made: string[] = [];
  afterEach(async () => {
    for (const dir of made.splice(0)) await fs.remove(dir);
  });

  it('is unique per applier and inside the system temp folder', () => {
    const a = tempDirOf(new PatchApplier(os.tmpdir()));
    const b = tempDirOf(new PatchApplier(os.tmpdir()));
    expect(a).not.toBe(b);
    expect(path.dirname(a)).toBe(os.tmpdir());
    expect(path.basename(a)).toMatch(/^thonnas-patches-/);
  });

  it('an applier that finishes removes only its own folder, not one another applier is still using', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'patch-temp-dir-'));
    made.push(root);
    const busy = new PatchApplier(root);
    const done = new PatchApplier(root);
    const busyDir = tempDirOf(busy);
    made.push(busyDir);
    await fs.ensureDir(busyDir);
    const inUse = path.join(busyDir, 'patch-in-use.diff');
    await fs.writeFile(inUse, 'diff', 'utf-8');

    await expect(done.applyPatches([], new Map(), 'no patches')).resolves.toEqual([]);

    expect(await fs.pathExists(inUse)).toBe(true);
    expect(await fs.pathExists(tempDirOf(done))).toBe(false);
  });
});

