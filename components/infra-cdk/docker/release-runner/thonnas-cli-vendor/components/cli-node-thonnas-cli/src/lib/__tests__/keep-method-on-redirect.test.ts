import * as http from 'http';
import { AddressInfo } from 'net';
import { keepMethodOnRedirect, sameHostHttpsTarget } from '../keep-method-on-redirect';
import { requestProjectLink } from '../project-link/project-link-client';

const redirect = (location: string, status = 301) => new Response(null, { status, headers: { location } });
const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200 });

describe('sameHostHttpsTarget', () => {
  it('follows only an upgrade of the same host to https', () => {
    expect(sameHostHttpsTarget('http://m.example.test/api/x', 'https://m.example.test:443/api/x')).toBe('https://m.example.test/api/x');
    expect(sameHostHttpsTarget('http://M.example.test/api/x', 'https://m.example.test/api/x?a=1')).toBe('https://m.example.test/api/x?a=1');
    expect(sameHostHttpsTarget('http://m.example.test/api/x', 'https://evil.example.test/api/x')).toBeNull();
    expect(sameHostHttpsTarget('https://m.example.test/api/x', 'http://m.example.test/api/x')).toBeNull();
    expect(sameHostHttpsTarget('http://m.example.test/api/x', '/elsewhere')).toBeNull(); // still http
    expect(sameHostHttpsTarget('http://m.example.test/api/x', null)).toBeNull();
    expect(sameHostHttpsTarget('not a url', 'https://m.example.test/')).toBeNull();
  });
});

describe('keepMethodOnRedirect', () => {
  const init = { method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: '{"name":"x"}' };

  it('re-sends a redirected POST to the https address with the same method, headers and body', async () => {
    for (const status of [301, 302, 307, 308]) {
      const f = jest.fn().mockResolvedValueOnce(redirect('https://m.example.test:443/api/v1/project-links', status)).mockResolvedValueOnce(ok());
      const res = await keepMethodOnRedirect(f as unknown as typeof fetch)('http://m.example.test/api/v1/project-links', init);
      expect(res.status).toBe(200);
      expect(f).toHaveBeenCalledTimes(2);
      expect(f.mock.calls[1][0]).toBe('https://m.example.test/api/v1/project-links');
      expect(f.mock.calls[1][1]).toMatchObject(init);
      expect(f.mock.calls[0][1].redirect).toBe('manual');
    }
  });

  it('never sends the request to another host or down to http: the redirect answer is returned as it is', async () => {
    for (const location of ['https://evil.example.test/steal', 'http://m.example.test/api']) {
      const f = jest.fn().mockResolvedValue(redirect(location));
      const res = await keepMethodOnRedirect(f as unknown as typeof fetch)('http://m.example.test/api', init);
      expect(res.status).toBe(301);
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it('follows one redirect only, and leaves a GET and an ordinary answer alone', async () => {
    const loop = jest.fn().mockResolvedValue(redirect('https://m.example.test/api'));
    expect((await keepMethodOnRedirect(loop as unknown as typeof fetch)('http://m.example.test/api', init)).status).toBe(301);
    expect(loop).toHaveBeenCalledTimes(2);
    const get = jest.fn().mockResolvedValue(ok());
    await keepMethodOnRedirect(get as unknown as typeof fetch)('http://m.example.test/api', { headers: { a: 'b' } });
    expect(get).toHaveBeenCalledWith('http://m.example.test/api', { headers: { a: 'b' } });
    const plain = jest.fn().mockResolvedValue(ok());
    await keepMethodOnRedirect(plain as unknown as typeof fetch)('https://m.example.test/api', init);
    expect(plain).toHaveBeenCalledTimes(1);
  });
});

describe('a marketplace address written with http:// (real HTTP server that redirects like the beta host)', () => {
  let server: http.Server;
  let port: number;
  const seen: string[] = [];
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seen.push(`${req.method} ${req.url}`);
      res.writeHead(301, { Location: `https://127.0.0.1:${port}${req.url}` });
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('the project lookup arrives as a POST and is sent on to https as a POST, not turned into a GET', async () => {
    const calls: Array<[string, string | undefined]> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push([String(url), init?.method]);
      if (String(url).startsWith('https://')) return new Response(JSON.stringify({ project: { id: 'a'.repeat(24), name: 'x', status: 'active', createdAt: '', lastActiveAt: '' }, created: false }), { status: 200 });
      return fetch(url, init);
    }) as unknown as typeof fetch;
    const result = await requestProjectLink({ registryUrl: `http://127.0.0.1:${port}`, token: 't', name: 'x', fetchImpl });
    expect(result.project.id).toBe('a'.repeat(24));
    expect(seen).toEqual(['POST /api/v1/project-links']);
    expect(calls).toEqual([
      [`http://127.0.0.1:${port}/api/v1/project-links`, 'POST'],
      [`https://127.0.0.1:${port}/api/v1/project-links`, 'POST'],
    ]);
  });
});

