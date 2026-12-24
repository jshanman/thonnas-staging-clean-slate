/**
 * Tests for the hardened tar stream extractor.
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { Readable } from 'stream';
import * as tar from 'tar';
import { extractTarStream } from '../safe-tar-extract';

/** Build a tar buffer from raw entries using node-tar's low-level header writer. */
function tarBuffer(entries: Array<{ path: string; type?: string; body?: string; linkpath?: string }>): Buffer {
  const chunks: Buffer[] = [];
  for (const e of entries) {
    const body = Buffer.from(e.body ?? '');
    const header = new tar.Header({
      path: e.path,
      type: (e.type ?? 'File') as never,
      size: e.type === 'SymbolicLink' || e.type === 'Link' || e.type === 'Directory' ? 0 : body.length,
      linkpath: e.linkpath,
      mode: 0o644,
      mtime: new Date(0),
    });
    const block = Buffer.alloc(512);
    header.encode(block, 0);
    chunks.push(block);
    if (body.length > 0 && !e.type) {
      chunks.push(body);
      const pad = (512 - (body.length % 512)) % 512;
      if (pad) chunks.push(Buffer.alloc(pad));
    }
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

describe('extractTarStream', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'safe-tar-'));
  });

  afterEach(async () => {
    await fs.remove(dir);
  });

  it('extracts regular files and directories', async () => {
    const buf = tarBuffer([
      { path: 'a/', type: 'Directory' },
      { path: 'a/b.txt', body: 'hello' },
      { path: 'top.txt', body: 'x' },
    ]);
    await extractTarStream(Readable.from([buf]), path.join(dir, 'out'));
    expect(await fs.readFile(path.join(dir, 'out', 'a', 'b.txt'), 'utf8')).toBe('hello');
    expect(await fs.readFile(path.join(dir, 'out', 'top.txt'), 'utf8')).toBe('x');
  });

  it('creates the destination directory when missing', async () => {
    await extractTarStream(Readable.from([tarBuffer([{ path: 'f.txt', body: 'z' }])]), path.join(dir, 'new', 'deep'));
    expect(await fs.pathExists(path.join(dir, 'new', 'deep', 'f.txt'))).toBe(true);
  });

  it('rejects an entry that traverses out of the destination', async () => {
    const buf = tarBuffer([{ path: '../escape.txt', body: 'bad' }]);
    await expect(extractTarStream(Readable.from([buf]), path.join(dir, 'out'))).rejects.toBeDefined();
    expect(await fs.pathExists(path.join(dir, 'escape.txt'))).toBe(false);
  });

  it('rejects an absolute-path entry rather than writing it', async () => {
    const abs = path.join(dir, 'abs-target.txt');
    const buf = tarBuffer([{ path: abs.replace(/\\/g, '/'), body: 'bad' }]);
    await expect(extractTarStream(Readable.from([buf]), path.join(dir, 'out'))).rejects.toBeDefined();
    expect(await fs.pathExists(abs)).toBe(false);
  });

  it('skips symlinks and hardlinks', async () => {
    const buf = tarBuffer([
      { path: 'real.txt', body: 'ok' },
      { path: 'sym', type: 'SymbolicLink', linkpath: '../outside' },
      { path: 'hard', type: 'Link', linkpath: 'real.txt' },
    ]);
    await extractTarStream(Readable.from([buf]), path.join(dir, 'out'));
    expect(await fs.pathExists(path.join(dir, 'out', 'real.txt'))).toBe(true);
    expect(await fs.pathExists(path.join(dir, 'out', 'sym'))).toBe(false);
    expect(await fs.pathExists(path.join(dir, 'out', 'hard'))).toBe(false);
  });

  it('propagates stream errors', async () => {
    const bad = new Readable({
      read() {
        this.destroy(new Error('boom'));
      },
    });
    await expect(extractTarStream(bad, path.join(dir, 'out'))).rejects.toThrow('boom');
  });
});

