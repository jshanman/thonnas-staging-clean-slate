import * as path from 'path';
import * as fs from 'fs';
import { validateScopeShape, checkPackageName, notOwnedMessage, isOwned } from '../package-scope';

const cases = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'scope-contract.cases.json'), 'utf8'),
) as { shape: Array<{ input: string; ok: boolean; scope?: string; code?: string }> };

describe('package-scope contract (shared with the marketplace API)', () => {
  it.each(cases.shape)('shape of %j', c => {
    const r = validateScopeShape(c.input);
    expect(r.ok).toBe(c.ok);
    if (r.ok) expect(r.scope).toBe(c.scope);
    else expect(r.code).toBe(c.code);
  });
});

describe('checkPackageName', () => {
  it('accepts @scope/name', () => {
    expect(checkPackageName('@acme/thing')).toEqual({ ok: true, scope: 'acme', name: 'thing', fullName: '@acme/thing' });
  });
  it('has no default scope: an unscoped name is an error that names a scope to use', () => {
    const r = checkPackageName('thing', ['acme']);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('@acme/<name>');
  });
  it('tells a developer with no namespace how to get one', () => {
    const r = checkPackageName('thing');
    if (!r.ok) expect(r.message).toContain('request a namespace');
  });
  it.each(['', '@acme', '@acme/', '@/x', '@a/b/c', '@a b/x', '@Acme/x', '@acme/..'])('rejects %j', n => {
    expect(checkPackageName(n).ok).toBe(false);
  });
  it('rejects non-strings', () => {
    expect(checkPackageName(undefined).ok).toBe(false);
  });
});

describe('ownership', () => {
  it('compares case-insensitively', () => {
    expect(isOwned('Acme', ['acme'])).toBe(true);
    expect(isOwned('other', ['acme'])).toBe(false);
  });
  it('names the scope and how to claim it', () => {
    const m = notOwnedMessage('thonnas', ['acme']);
    expect(m).toContain('@thonnas');
    expect(m).toContain('@acme');
    expect(m).toContain('Request');
  });
});

