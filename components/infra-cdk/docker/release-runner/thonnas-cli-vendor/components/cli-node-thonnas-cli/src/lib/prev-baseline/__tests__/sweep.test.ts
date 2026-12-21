/**
 * sweepStaleBaselines with temp directories (no git needed).
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { Logger } from '../../logger';
import { BASELINE_MARKER_FILE } from '../snapshot';
import { SWEEP_MAX_AGE_MS, sweepStaleBaselines } from '../sweep';
import type { BaselineMarker } from '../types';

const DEAD_PID = 9999999;

function mark(dir: string, over: Partial<BaselineMarker> = {}): void {
  fs.ensureDirSync(path.join(dir, 'tree'));
  const marker: BaselineMarker = {
    schema: 1,
    pid: process.pid,
    createdAt: new Date().toISOString(),
    packageName: '@thonnas/tm-x',
    version: '1.0.0',
    commit: 'a'.repeat(40),
    ...over,
  };
  fs.writeJsonSync(path.join(dir, BASELINE_MARKER_FILE), marker);
}

describe('sweepStaleBaselines', () => {
  let root: string;
  let tmpRoot: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-'));
    tmpRoot = path.join(root, 'prev-baseline');
    fs.ensureDirSync(tmpRoot);
    jest.spyOn(Logger, 'info').mockImplementation(() => undefined);
    jest.spyOn(Logger, 'debug').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    fs.removeSync(root);
  });

  it('removes a marked directory whose pid is dead', async () => {
    mark(path.join(tmpRoot, 'dead'), { pid: DEAD_PID });
    fs.writeFileSync(path.join(tmpRoot, 'keep.txt'), 'x');
    expect(await sweepStaleBaselines(tmpRoot)).toEqual(['dead']);
    expect(fs.existsSync(path.join(tmpRoot, 'dead'))).toBe(false);
  });

  it('keeps this run own directory (live pid, fresh)', async () => {
    mark(path.join(tmpRoot, 'mine'));
    expect(await sweepStaleBaselines(tmpRoot)).toEqual([]);
    expect(fs.existsSync(path.join(tmpRoot, 'mine'))).toBe(true);
  });

  it('keeps another live process fresh directory (concurrent build)', async () => {
    mark(path.join(tmpRoot, 'parent'), { pid: process.ppid });
    expect(await sweepStaleBaselines(tmpRoot)).toEqual([]);
    expect(fs.existsSync(path.join(tmpRoot, 'parent'))).toBe(true);
  });

  it('removes a live-pid directory older than 24h (pid-reuse backstop)', async () => {
    const old = new Date(Date.now() - SWEEP_MAX_AGE_MS - 60_000).toISOString();
    mark(path.join(tmpRoot, 'old'), { pid: process.ppid, createdAt: old });
    expect(await sweepStaleBaselines(tmpRoot)).toEqual(['old']);
  });

  it('never touches an unmarked directory, a sibling file or an unrelated directory', async () => {
    fs.ensureDirSync(path.join(tmpRoot, 'unmarked', 'tree'));
    fs.writeFileSync(path.join(tmpRoot, 'note.txt'), 'x');
    fs.ensureDirSync(path.join(root, 'other'));
    mark(path.join(tmpRoot, 'dead'), { pid: DEAD_PID });
    expect(await sweepStaleBaselines(tmpRoot)).toEqual(['dead']);
    expect(fs.existsSync(path.join(tmpRoot, 'unmarked', 'tree'))).toBe(true);
    expect(fs.existsSync(path.join(tmpRoot, 'note.txt'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'other'))).toBe(true);
  });

  it('leaves a corrupt or foreign marker alone', async () => {
    fs.ensureDirSync(path.join(tmpRoot, 'corrupt'));
    fs.writeFileSync(path.join(tmpRoot, 'corrupt', BASELINE_MARKER_FILE), '{not json');
    fs.ensureDirSync(path.join(tmpRoot, 'foreign'));
    fs.writeJsonSync(path.join(tmpRoot, 'foreign', BASELINE_MARKER_FILE), { schema: 2, pid: DEAD_PID });
    expect(await sweepStaleBaselines(tmpRoot)).toEqual([]);
    expect(fs.existsSync(path.join(tmpRoot, 'corrupt'))).toBe(true);
    expect(fs.existsSync(path.join(tmpRoot, 'foreign'))).toBe(true);
  });

  it('does not follow a symlinked child', async () => {
    const outside = path.join(root, 'outside');
    mark(outside, { pid: DEAD_PID });
    try {
      fs.symlinkSync(outside, path.join(tmpRoot, 'link'), 'junction');
    } catch {
      return; // symlinks unavailable on this machine
    }
    expect(await sweepStaleBaselines(tmpRoot)).toEqual([]);
    expect(fs.existsSync(path.join(outside, BASELINE_MARKER_FILE))).toBe(true);
  });

  it('tidies an empty root after removing the last stale directory', async () => {
    mark(path.join(tmpRoot, 'dead'), { pid: DEAD_PID });
    await sweepStaleBaselines(tmpRoot);
    expect(fs.existsSync(tmpRoot)).toBe(false);
  });

  it('returns quietly when the root does not exist', async () => {
    expect(await sweepStaleBaselines(path.join(root, 'missing'))).toEqual([]);
  });

  it('logs each removal unless quiet', async () => {
    mark(path.join(tmpRoot, 'a'), { pid: DEAD_PID });
    mark(path.join(tmpRoot, 'b'), { pid: DEAD_PID });
    await sweepStaleBaselines(tmpRoot, { quiet: true });
    expect(Logger.info).not.toHaveBeenCalled();
    mark(path.join(tmpRoot, 'c'), { pid: DEAD_PID });
    await sweepStaleBaselines(tmpRoot);
    expect(Logger.info).toHaveBeenCalledWith(expect.stringContaining('c'));
  });
});

