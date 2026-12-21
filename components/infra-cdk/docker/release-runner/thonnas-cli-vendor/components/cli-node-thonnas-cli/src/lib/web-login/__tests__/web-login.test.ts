/**
 * Tests of the browser handoff of `thonnas login --web`, against the real loopback listener.
 */

// @intent Test web login: state check, PKCE, single use, timeout, listener always closed

import { createHash } from 'crypto';
import * as net from 'net';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

import { DEFAULT_WEB_LOGIN_TIMEOUT_MS, resolveAuthorizeUrl, runWebLogin, WEB_LOGIN_URL_ENV } from '../web-login';
import { browserCommand } from '../open-browser';

const REGISTRY = 'http://localhost:3003';
const CODE = 'c'.repeat(43);

const mockFetch = jest.fn();
global.fetch = mockFetch as any;

// The browser's visit to the listener (fetch is mocked).
// @intent A raw socket, not http.get: nock patches the http module for the whole jest worker, and a suite that ran earlier in the same worker left it
// patched, so http.get to the loopback listener threw inside the interceptor. It passed alone and failed in the full run and in CI.
function visit(url: string): Promise<{ status: number; body: string }> {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(target.port), target.hostname, () => {
      socket.write(`GET ${target.pathname}${target.search} HTTP/1.1\r\nHost: ${target.host}\r\nConnection: close\r\n\r\n`);
    });
    let raw = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => (raw += chunk));
    socket.on('error', reject);
    socket.on('end', () => {
      const split = raw.indexOf('\r\n\r\n');
      resolve({ status: Number(raw.slice(9, 12)), body: split === -1 ? '' : raw.slice(split + 4) });
    });
  });
}

function marketplace(tokenAnswer: { ok: boolean; status?: number; body: unknown } = { ok: true, body: { access_token: 'jwt.token.here', user: { id: 'u1', email: 'dev@example.com' }, decisions: { any: 1 } } }) {
  mockFetch.mockImplementation(async (url: string) => {
    if (url.endsWith('/api/v1/cli-auth/config')) return { ok: true, status: 200, json: async () => ({ authorizeUrl: 'https://web.example/cli-auth' }) };
    if (url.endsWith('/api/v1/cli-auth/token')) {
      return { ok: tokenAnswer.ok, status: tokenAnswer.status ?? 200, json: async () => tokenAnswer.body, text: async () => JSON.stringify(tokenAnswer.body) };
    }
    throw new Error(`unexpected fetch ${url}`);
  });
}

const tokenCalls = () => mockFetch.mock.calls.filter(([url]) => String(url).endsWith('/cli-auth/token'));

describe('runWebLogin', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    delete process.env[WEB_LOGIN_URL_ENV];
  });

  it('opens the page of the marketplace with a loopback callback, a state and a PKCE challenge', async () => {
    marketplace();
    let page!: URL;
    await runWebLogin({
      registryUrl: REGISTRY,
      openBrowser: async (url) => {
        page = new URL(url);
        void visit(`${page.searchParams.get('callback')}?code=${CODE}&state=${page.searchParams.get('state')}`);
        return true;
      },
    });
    expect(`${page.origin}${page.pathname}`).toBe('https://web.example/cli-auth');
    expect(page.searchParams.get('callback')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(page.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(page.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('exchanges the code with the verifier of the challenge and returns the token, the email and the decisions', async () => {
    marketplace();
    let challenge = '';
    const result = await runWebLogin({
      registryUrl: REGISTRY,
      openBrowser: async (url) => {
        const page = new URL(url);
        challenge = page.searchParams.get('code_challenge')!;
        const answer = await visit(`${page.searchParams.get('callback')}?code=${CODE}&state=${page.searchParams.get('state')}`);
        expect(answer.status).toBe(200);
        expect(answer.body).toContain('signed in');
        return true;
      },
    });
    expect(result).toEqual({ accessToken: 'jwt.token.here', email: 'dev@example.com', decisions: { any: 1 } });
    const [url, init] = tokenCalls()[0];
    expect(url).toBe(`${REGISTRY}/api/v1/cli-auth/token`);
    const sent = JSON.parse(init.body);
    expect(sent.code).toBe(CODE);
    expect(createHash('sha256').update(sent.codeVerifier).digest('base64url')).toBe(challenge);
  });

  // A registry that answers the http token URL with a redirect to `location`
  function redirectingMarketplace(registry: string, location: string) {
    mockFetch.mockImplementation(async (url: string) => {
      if (url.endsWith('/api/v1/cli-auth/config')) return { ok: true, status: 200, json: async () => ({ authorizeUrl: 'https://web.example/cli-auth' }) };
      if (url === `${registry}/api/v1/cli-auth/token`) return { ok: false, status: 301, headers: new Headers({ location }), text: async () => 'Moved' };
      if (url.startsWith('https://') && url.endsWith('/api/v1/cli-auth/token')) return { ok: true, status: 200, json: async () => ({ access_token: 'jwt.token.here', user: { email: 'dev@example.com' } }) };
      throw new Error(`unexpected fetch ${url}`);
    });
  }
  const finish = async (url: string) => {
    const page = new URL(url);
    void visit(`${page.searchParams.get('callback')}?code=${CODE}&state=${page.searchParams.get('state')}`);
    return true;
  };

  it('repeats the exchange as a POST when an http registry redirects the same URL to https', async () => {
    const registry = 'http://registry.example';
    // with the explicit default port, as the beta proxy sends it
    redirectingMarketplace(registry, 'https://registry.example:443/api/v1/cli-auth/token');
    const result = await runWebLogin({ registryUrl: registry, openBrowser: finish });
    expect(result.accessToken).toBe('jwt.token.here');
    const calls = tokenCalls();
    expect(calls.map(([url]) => url)).toEqual([`${registry}/api/v1/cli-auth/token`, 'https://registry.example:443/api/v1/cli-auth/token']);
    expect(calls.every(([, init]) => init.method === 'POST' && init.redirect === 'manual')).toBe(true);
  });

  it('does not send the code to another host when the registry redirects elsewhere', async () => {
    const registry = 'http://registry.example';
    redirectingMarketplace(registry, 'https://evil.example/api/v1/cli-auth/token');
    await expect(runWebLogin({ registryUrl: registry, openBrowser: finish })).rejects.toThrow('HTTP 301');
    expect(tokenCalls()).toHaveLength(1);
  });

  it('refuses a callback with another state, exchanges nothing for it, and keeps waiting for the right one', async () => {
    marketplace();
    const result = await runWebLogin({
      registryUrl: REGISTRY,
      openBrowser: async (url) => {
        const page = new URL(url);
        const callback = page.searchParams.get('callback');
        const forged = await visit(`${callback}?code=${CODE}&state=${'x'.repeat(43)}`);
        expect(forged.status).toBe(400);
        expect(tokenCalls()).toHaveLength(0);
        void visit(`${callback}?code=${CODE}&state=${page.searchParams.get('state')}`);
        return true;
      },
    });
    expect(result.accessToken).toBe('jwt.token.here');
    expect(tokenCalls()).toHaveLength(1);
  });

  it('answers 404 on any other path and never treats it as a callback', async () => {
    marketplace();
    await runWebLogin({
      registryUrl: REGISTRY,
      openBrowser: async (url) => {
        const page = new URL(url);
        const callback = new URL(page.searchParams.get('callback')!);
        expect((await visit(`${callback.origin}/?code=${CODE}&state=${page.searchParams.get('state')}`)).status).toBe(404);
        void visit(`${callback}?code=${CODE}&state=${page.searchParams.get('state')}`);
        return true;
      },
    });
    expect(tokenCalls()).toHaveLength(1);
  });

  it('fails with the reason of the marketplace when the code is refused, and tells the browser', async () => {
    marketplace({ ok: false, status: 400, body: { code: 'invalid_grant' } });
    let seen: Promise<{ status: number; body: string }> | undefined;
    await expect(
      runWebLogin({
        registryUrl: REGISTRY,
        openBrowser: async (url) => {
          const page = new URL(url);
          seen = visit(`${page.searchParams.get('callback')}?code=${CODE}&state=${page.searchParams.get('state')}`);
          return true;
        },
      }),
    ).rejects.toThrow(/Authentication failed \(HTTP 400\).*invalid_grant/);
    expect((await seen)!.status).toBe(502);
  });

  // @intent The visitor is not signed in to the marketplace: the page parks the CLI link as the sign-in page's return address, the visitor signs in
  // (seconds to minutes), and only then does the browser come back. The CLI must still be listening, and the link must mean the same after the detour.
  describe('when the visitor has to sign in on the marketplace first', () => {
    it('keeps waiting while the sign-in page is open and takes the callback that arrives afterwards', async () => {
      marketplace();
      let cameBackAfterMs = 0;
      const started = Date.now();
      const result = await runWebLogin({
        registryUrl: REGISTRY,
        openBrowser: async (url) => {
          const page = new URL(url);
          // the sign-in page loads other things from the same browser first; none of it is a callback
          setTimeout(() => void visit(`${new URL(page.searchParams.get('callback')!).origin}/favicon.ico`).catch(() => undefined), 20);
          setTimeout(() => {
            cameBackAfterMs = Date.now() - started;
            void visit(`${page.searchParams.get('callback')}?code=${CODE}&state=${page.searchParams.get('state')}`);
          }, 400);
          return true;
        },
      });
      expect(cameBackAfterMs).toBeGreaterThanOrEqual(350);
      expect(result.accessToken).toBe('jwt.token.here');
      expect(result.email).toBe('dev@example.com');
      expect(tokenCalls()).toHaveLength(1);
    });

    it('the link means the same after travelling as the return address of the sign-in page', async () => {
      marketplace();
      let opened = '';
      let afterDetour!: URLSearchParams;
      const result = await runWebLogin({
        registryUrl: REGISTRY,
        openBrowser: async (url) => {
          opened = url;
          const page = new URL(url);
          // what the web app does: /auth/login?returnUrl=<path and query of the link>, then back to that address after sign-in
          const loginUrl = new URL(`/auth/login?returnUrl=${encodeURIComponent(page.pathname + page.search)}`, page.origin);
          const returned = new URL(loginUrl.searchParams.get('returnUrl')!, page.origin);
          afterDetour = returned.searchParams;
          void visit(`${afterDetour.get('callback')}?code=${CODE}&state=${afterDetour.get('state')}`);
          return true;
        },
      });
      const before = new URL(opened).searchParams;
      for (const key of ['callback', 'state', 'code_challenge']) expect(afterDetour.get(key)).toBe(before.get(key));
      // the address is a same-site path with nothing the sign-in page refuses as a return address (no scheme, no backslash, plain ASCII)
      const returnUrl = new URL(opened).pathname + new URL(opened).search;
      expect(returnUrl).toMatch(/^\/(?!\/)[\x20-\x7e]*$/);
      expect(returnUrl).not.toContain('\\');
      expect(result.accessToken).toBe('jwt.token.here');
    });

    it('gives the visitor at least five minutes to sign in before it gives up', () => {
      expect(DEFAULT_WEB_LOGIN_TIMEOUT_MS).toBeGreaterThanOrEqual(5 * 60_000);
    });
  });

  it('times out when the browser never comes back, and closes the listener', async () => {
    marketplace();
    let callback = '';
    await expect(
      runWebLogin({
        registryUrl: REGISTRY,
        timeoutMs: 50,
        openBrowser: async (url) => {
          callback = new URL(url).searchParams.get('callback')!;
          return false;
        },
      }),
    ).rejects.toThrow(/Timed out/);
    await expect(visit(`${callback}?code=${CODE}&state=x`)).rejects.toThrow();
  });

  it('closes the listener after a successful login', async () => {
    marketplace();
    let callback = '';
    await runWebLogin({
      registryUrl: REGISTRY,
      openBrowser: async (url) => {
        const page = new URL(url);
        callback = page.searchParams.get('callback')!;
        void visit(`${callback}?code=${CODE}&state=${page.searchParams.get('state')}`);
        return true;
      },
    });
    await expect(visit(`${callback}?code=${CODE}&state=x`)).rejects.toThrow();
  });

  it('reports whether the browser opened, with the page URL', async () => {
    marketplace();
    const onAuthorizeUrl = jest.fn();
    await runWebLogin({
      registryUrl: REGISTRY,
      onAuthorizeUrl,
      openBrowser: async (url) => {
        const page = new URL(url);
        void visit(`${page.searchParams.get('callback')}?code=${CODE}&state=${page.searchParams.get('state')}`);
        return false;
      },
    });
    expect(onAuthorizeUrl).toHaveBeenCalledWith(expect.stringContaining('https://web.example/cli-auth?callback='), false);
  });
});

describe('resolveAuthorizeUrl', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    delete process.env[WEB_LOGIN_URL_ENV];
  });

  it('says so when the marketplace has no web login', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404 });
    await expect(resolveAuthorizeUrl(REGISTRY)).rejects.toThrow(/does not support web login/);
  });

  it('says so when the marketplace is unreachable', async () => {
    mockFetch.mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(resolveAuthorizeUrl(REGISTRY)).rejects.toThrow(/Could not connect to marketplace/);
  });

  it('refuses a plain-http page that is not on this machine', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ authorizeUrl: 'http://web.example/cli-auth' }) });
    await expect(resolveAuthorizeUrl(REGISTRY)).rejects.toThrow(/must use https/);
  });

  it('accepts a local page over http, and the env var wins over the marketplace', async () => {
    process.env[WEB_LOGIN_URL_ENV] = 'http://localhost:4200/cli-auth';
    expect((await resolveAuthorizeUrl(REGISTRY)).toString()).toBe('http://localhost:4200/cli-auth');
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe('browserCommand', () => {
  it('passes the URL as one argument on every platform (no shell line)', () => {
    const url = 'https://web.example/cli-auth?callback=http%3A%2F%2F127.0.0.1%3A5000%2Fcallback&state=a&code_challenge=b';
    expect(browserCommand(url, 'win32')).toEqual({ command: 'rundll32', args: ['url.dll,FileProtocolHandler', url] });
    expect(browserCommand(url, 'darwin')).toEqual({ command: 'open', args: [url] });
    expect(browserCommand(url, 'linux')).toEqual({ command: 'xdg-open', args: [url] });
  });
});

