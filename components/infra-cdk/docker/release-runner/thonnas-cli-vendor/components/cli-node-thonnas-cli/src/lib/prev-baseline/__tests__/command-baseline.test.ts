import {
  describeBaseline,
  findBaselineFlagConflict,
  releaseBaseline,
  unscopedPackageName,
} from '../command-baseline';
import type { BaselineHandle } from '../types';

function handle(over: Partial<BaselineHandle> = {}): BaselineHandle {
  return {
    source: 'tag',
    owned: true,
    path: '/tmp/x/tree',
    ownerDir: '/tmp/x',
    version: '1.0.0',
    tag: '1.0.0',
    commit: 'abc1234',
    release: jest.fn(async () => undefined),
    ...over,
  };
}

describe('findBaselineFlagConflict', () => {
  it('accepts every single flag and no flags', () => {
    expect(findBaselineFlagConflict({})).toBeNull();
    expect(findBaselineFlagConflict({ prevRef: '1.0.0' })).toBeNull();
    expect(findBaselineFlagConflict({ prevVersion: '../x' })).toBeNull();
    expect(findBaselineFlagConflict({ noUpdateSet: true })).toBeNull();
  });

  it.each([
    [{ prevVersion: 'p', noUpdateSet: true }, '--prev-version', '--no-update-set'],
    [{ prevRef: 'r', prevVersion: 'p' }, '--prev-ref', '--prev-version'],
    [{ prevRef: 'r', noUpdateSet: true }, '--prev-ref', '--no-update-set'],
  ])('rejects %j naming both flags', (opts, a, b) => {
    const msg = findBaselineFlagConflict(opts);
    expect(msg).toContain('mutually exclusive');
    expect(msg).toContain(a);
    expect(msg).toContain(b);
  });

  it('treats an empty --prev-ref as given (L-8)', () => {
    expect(findBaselineFlagConflict({ prevRef: '', noUpdateSet: true })).toContain('--prev-ref');
    expect(findBaselineFlagConflict({ prevRef: '', prevVersion: 'p' })).toContain('--prev-ref');
  });
});

describe('unscopedPackageName', () => {
  it('drops the npm scope', () => {
    expect(unscopedPackageName('@thonnas/tm-user')).toBe('tm-user');
    expect(unscopedPackageName('plain')).toBe('plain');
  });
});

describe('describeBaseline', () => {
  it('reports none without a handle or for the none source', () => {
    expect(describeBaseline(undefined, undefined)).toEqual({ source: 'none' });
    expect(describeBaseline(handle({ source: 'none' }), undefined)).toEqual({ source: 'none' });
  });

  it('describes a tag baseline', () => {
    expect(describeBaseline(handle(), undefined)).toEqual({
      source: 'tag',
      version: '1.0.0',
      tag: '1.0.0',
      commit: 'abc1234',
      path: '/tmp/x/tree',
      retained: false,
    });
  });

  it('leaves out fields that do not apply and falls back to fromVersion', () => {
    const out = describeBaseline(
      handle({ source: 'path', owned: false, version: undefined, tag: undefined, commit: undefined, path: '/p' }),
      '0.9.0',
    );
    expect(out).toEqual({ source: 'path', version: '0.9.0', path: '/p', retained: false });
  });
});

describe('releaseBaseline', () => {
  let stderr: jest.SpyInstance;
  beforeEach(() => {
    stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });
  afterEach(() => stderr.mockRestore());

  it('does nothing without a handle', async () => {
    await expect(releaseBaseline(undefined, true)).resolves.toBeUndefined();
    expect(stderr).not.toHaveBeenCalled();
  });

  it('releases on success without printing', async () => {
    const h = handle();
    await releaseBaseline(h, true);
    expect(h.release).toHaveBeenCalledWith(true);
    expect(stderr).not.toHaveBeenCalled();
  });

  it('keeps an owned baseline on failure and prints where it is', async () => {
    const h = handle();
    await releaseBaseline(h, false);
    expect(h.release).toHaveBeenCalledWith(false);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('kept at /tmp/x'));
  });

  it('prints nothing on failure for a user-supplied path', async () => {
    await releaseBaseline(handle({ owned: false, ownerDir: undefined }), false);
    expect(stderr).not.toHaveBeenCalled();
  });

  it('never throws when release fails', async () => {
    const h = handle({ release: jest.fn(async () => { throw new Error('boom'); }) });
    await expect(releaseBaseline(h, true)).resolves.toBeUndefined();
  });
});

