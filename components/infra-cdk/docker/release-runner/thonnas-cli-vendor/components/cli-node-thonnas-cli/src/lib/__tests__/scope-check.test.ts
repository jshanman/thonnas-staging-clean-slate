import * as http from 'http';
import { AddressInfo } from 'net';
import { fetchOwnedScopes } from '../namespace-ownership-client';
import { checkManifestScope, tokenIsSuperAdmin } from '../scope-check';
import { AuthTokenResolver } from '../auth-token-resolver';

let server: http.Server;
let base = '';
let mode: 'ok' | '401' | '500' | 'bad' = 'ok';
let lastAuth = '';

beforeAll(async () => {
  server = http.createServer((req, res) => {
    lastAuth = String(req.headers.authorization || '');
    if (req.url !== '/api/v1/namespaces/mine') { res.statusCode = 404; return res.end(); }
    if (mode === '401') { res.statusCode = 401; return res.end('{}'); }
    if (mode === '500') { res.statusCode = 500; return res.end('{}'); }
    res.setHeader('content-type', 'application/json');
    res.end(mode === 'bad' ? '{"x":1}' : JSON.stringify({ namespaces: [{ scope: 'Acme', since: 'x' }], claims: [] }));
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => { mode = 'ok'; lastAuth = ''; jest.restoreAllMocks(); });

describe('fetchOwnedScopes', () => {
  it('returns lowercase scopes and sends the token', async () => {
    const r = await fetchOwnedScopes({ registryUrl: base + '/', token: 't1' });
    expect(r).toEqual({ status: 'ok', scopes: ['acme'] });
    expect(lastAuth).toBe('Bearer t1');
  });
  it('401 is unauthorized', async () => { mode = '401'; expect((await fetchOwnedScopes({ registryUrl: base, token: 't' })).status).toBe('unauthorized'); });
  it('500 and odd bodies are unreachable', async () => {
    mode = '500'; expect((await fetchOwnedScopes({ registryUrl: base, token: 't' })).status).toBe('unreachable');
    mode = 'bad'; expect((await fetchOwnedScopes({ registryUrl: base, token: 't' })).status).toBe('unreachable');
  });
  it('a closed port is unreachable, not a throw', async () => {
    expect((await fetchOwnedScopes({ registryUrl: 'http://127.0.0.1:1', token: 't', timeoutMs: 500 })).status).toBe('unreachable');
  });
  it('no token means no request', async () => {
    expect((await fetchOwnedScopes({ registryUrl: base, token: null })).status).toBe('unreachable');
    expect(lastAuth).toBe('');
  });
});

describe('checkManifestScope', () => {
  const signedIn = () => jest.spyOn(AuthTokenResolver, 'resolveToken').mockResolvedValue('t');
  it('passes an owned scope', async () => {
    signedIn();
    const r = await checkManifestScope('@acme/x', { registryUrl: base });
    expect(r.ok).toBe(true);
  });
  it('stops on a scope the developer does not own and says how to claim it', async () => {
    signedIn();
    const r = await checkManifestScope('@thonnas/x', { registryUrl: base });
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.message).toContain('@thonnas'); expect(r.message).toContain('Request'); }
  });
  it('an unscoped name stops and suggests an owned scope', async () => {
    signedIn();
    const r = await checkManifestScope('x', { registryUrl: base });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('@acme/<name>');
  });
  it('offline: warns and continues (AC-4.3)', async () => {
    signedIn();
    const r = await checkManifestScope('@thonnas/x', { registryUrl: 'http://127.0.0.1:1' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warning).toContain('Could not check');
  });
  it('signed out: shape only, no warning', async () => {
    jest.spyOn(AuthTokenResolver, 'resolveToken').mockResolvedValue(null);
    const r = await checkManifestScope('@thonnas/x', { registryUrl: base });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warning).toBeUndefined();
  });
  it('shape error is reported even offline', async () => {
    jest.spyOn(AuthTokenResolver, 'resolveToken').mockResolvedValue(null);
    expect((await checkManifestScope('plain', {})).ok).toBe(false);
  });
});

describe('checkManifestScope robustness', () => {
  it('an unreadable token store is treated as signed out, not as a failed build', async () => {
    jest.spyOn(AuthTokenResolver, 'resolveToken').mockRejectedValue(new Error('boom'));
    const r = await checkManifestScope('@acme/x', { registryUrl: 'http://127.0.0.1:1' });
    expect(r.ok).toBe(true);
  });
});

describe('super-admin publishing (admin override)', () => {
  const jwt = (roles: unknown) => `h.${Buffer.from(JSON.stringify({ roles })).toString('base64url')}.s`;
  it('is warned, not stopped, in a scope the admin does not own', async () => {
    jest.spyOn(AuthTokenResolver, 'resolveToken').mockResolvedValue(jwt(['user', 'super-admin']));
    const r = await checkManifestScope('@thonnas/x', { registryUrl: base });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warning).toContain('admin override');
  });
  it('a publisher token is still stopped', async () => {
    jest.spyOn(AuthTokenResolver, 'resolveToken').mockResolvedValue(jwt(['publisher']));
    expect((await checkManifestScope('@thonnas/x', { registryUrl: base })).ok).toBe(false);
  });
  it('a malformed token is never an admin', () => {
    expect(tokenIsSuperAdmin('nonsense')).toBe(false);
    expect(tokenIsSuperAdmin(null)).toBe(false);
  });
});

