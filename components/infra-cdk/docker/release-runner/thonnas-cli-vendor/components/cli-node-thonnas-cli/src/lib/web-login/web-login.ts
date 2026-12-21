/**
 * `thonnas login --web`: sign the CLI in through a web session of the marketplace.
 *
 * The CLI listens on a loopback port, opens the marketplace's /cli-auth page and waits. A signed-in browser is sent
 * straight back to the listener with a one-time code; the CLI exchanges the code for the access token over its own
 * connection to the marketplace. The token never passes through the browser. Three things protect the handoff:
 * `state` (the callback belongs to this run), PKCE (the code is useless without a secret that never left this
 * process) and the marketplace's rule that a code works once and for two minutes.
 */

import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { Logger } from '../logger';

export const DEFAULT_WEB_LOGIN_TIMEOUT_MS = 5 * 60_000;
export const WEB_LOGIN_URL_ENV = 'THONNAS_WEB_LOGIN_URL';
const CALLBACK_PATH = '/callback';
const LOOPBACK_HOST = '127.0.0.1';
const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface WebLoginResult {
  accessToken: string;
  email?: string;
  decisions?: unknown;
}

export interface WebLoginOptions {
  registryUrl: string;
  /** Opens the page; answers false when no browser could be started. */
  openBrowser: (url: string) => Promise<boolean>;
  /** Told the page URL before the browser opens, so the user can open it by hand. */
  onAuthorizeUrl?: (url: string, opened: boolean) => void;
  timeoutMs?: number;
}

const base64Url = (bytes: Buffer): string => bytes.toString('base64url');

// @intent Compare the returned state without leaking where it differs
function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

// @intent Only a loopback page may be plain http: anything else must be https
function assertSafePageUrl(raw: string, source: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`The web login page from ${source} is not a URL: ${raw}`);
  }
  const loopback = url.hostname === 'localhost' || url.hostname === LOOPBACK_HOST || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error(`The web login page from ${source} must use https: ${raw}`);
  }
  return url;
}

// @intent Ask the marketplace where its web login page is; an env var overrides it for local stacks
export async function resolveAuthorizeUrl(registryUrl: string): Promise<URL> {
  const override = process.env[WEB_LOGIN_URL_ENV]?.trim();
  if (override) return assertSafePageUrl(override, WEB_LOGIN_URL_ENV);

  const configUrl = `${registryUrl}/api/v1/cli-auth/config`;
  let response: Response;
  try {
    response = await fetch(configUrl);
  } catch (error: any) {
    throw new Error(`Could not connect to marketplace at ${registryUrl}. Is the marketplace running? Error: ${error.message}`);
  }
  if (response.status === 404) {
    throw new Error(`The marketplace at ${registryUrl} does not support web login yet. Use \`thonnas login\` instead.`);
  }
  if (!response.ok) throw new Error(`Could not start web login (HTTP ${response.status} from ${configUrl})`);
  const body = (await response.json()) as { authorizeUrl?: unknown };
  if (typeof body.authorizeUrl !== 'string') throw new Error('Invalid response from marketplace: missing authorizeUrl');
  return assertSafePageUrl(body.authorizeUrl, 'the marketplace');
}

// @intent Exchange the one-time code over the CLI's own connection; the verifier proves this process started the login
async function exchangeCode(registryUrl: string, code: string, codeVerifier: string): Promise<WebLoginResult> {
  let response: Response;
  try {
    const tokenUrl = `${registryUrl}/api/v1/cli-auth/token`;
    const post = (url: string) =>
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, codeVerifier }), redirect: 'manual' });
    response = await post(tokenUrl);
    // @intent Installs that still have the old http:// registry default get a 301 to https, and fetch turns a redirected POST into a GET (the login
    // then failed after the browser step). Follow only the exact same URL on https, once: the code must never be sent to another host or path.
    // @intent Compared as parsed URLs: the beta proxy answers with an explicit :443, which is the same https URL.
    const location = response.headers?.get('location');
    const sameUrlOnHttps = (target: string) => { try { return tokenUrl.startsWith('http:') && new URL(target).href === new URL(tokenUrl.replace(/^http:/, 'https:')).href; } catch { return false; } };
    if ([301, 302, 307, 308].includes(response.status) && location && sameUrlOnHttps(location)) {
      response = await post(location);
    }
  } catch (error: any) {
    throw new Error(`Could not connect to marketplace at ${registryUrl}. Error: ${error.message}`);
  }
  if (!response.ok) {
    throw new Error(`Authentication failed (HTTP ${response.status}): ${await response.text()}`);
  }
  const data = (await response.json()) as { access_token?: unknown; user?: { email?: unknown }; decisions?: unknown };
  if (typeof data.access_token !== 'string' || !data.access_token) {
    throw new Error('Invalid response from marketplace: missing access_token');
  }
  return { accessToken: data.access_token, email: typeof data.user?.email === 'string' ? data.user.email : undefined, decisions: data.decisions };
}

function page(title: string, text: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Thonnas CLI</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p></body></html>`;
}

function respond(res: http.ServerResponse, status: number, title: string, text: string): void {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' });
  res.end(page(title, text));
}

// @intent Run the whole browser handoff and return the token; always close the listener, on success, failure and timeout
export async function runWebLogin(options: WebLoginOptions): Promise<WebLoginResult> {
  const { registryUrl, timeoutMs = DEFAULT_WEB_LOGIN_TIMEOUT_MS } = options;
  const authorizeUrl = await resolveAuthorizeUrl(registryUrl);

  const state = base64Url(randomBytes(32));
  const codeVerifier = base64Url(randomBytes(32));
  const codeChallenge = createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');

  let settle: (outcome: { result: WebLoginResult } | { error: Error }) => void = () => undefined;
  const outcome = new Promise<{ result: WebLoginResult } | { error: Error }>((resolve) => (settle = resolve));
  let used = false;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${LOOPBACK_HOST}`);
    if (req.method !== 'GET' || url.pathname !== CALLBACK_PATH) {
      respond(res, 404, 'Not found', 'This address only finishes a Thonnas CLI sign-in.');
      return;
    }
    const returnedState = url.searchParams.get('state') ?? '';
    const code = url.searchParams.get('code') ?? '';
    // @intent A callback with another state is not ours: refuse it and keep waiting, so a stray request cannot end the login
    if (!sameText(returnedState, state) || !CODE_PATTERN.test(code)) {
      Logger.debug('Web login: ignored a callback with a wrong state or a malformed code');
      respond(res, 400, 'This sign-in link is not valid', 'Return to your terminal and run <code>thonnas login --web</code> again.');
      return;
    }
    if (used) {
      respond(res, 400, 'This sign-in link was already used', 'Return to your terminal.');
      return;
    }
    used = true;
    exchangeCode(registryUrl, code, codeVerifier).then(
      (result) => {
        respond(res, 200, 'The Thonnas CLI is signed in', 'You can close this tab and return to your terminal.');
        settle({ result });
      },
      (error: Error) => {
        respond(res, 502, 'The Thonnas CLI could not be signed in', 'Return to your terminal for the reason.');
        settle({ error });
      },
    );
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    // Port 0: the system picks a free port; loopback only, so no other machine can reach the listener
    server.listen(0, LOOPBACK_HOST, () => resolve());
  });

  let timer: NodeJS.Timeout | undefined;
  try {
    const port = (server.address() as AddressInfo).port;
    authorizeUrl.searchParams.set('callback', `http://${LOOPBACK_HOST}:${port}${CALLBACK_PATH}`);
    authorizeUrl.searchParams.set('state', state);
    authorizeUrl.searchParams.set('code_challenge', codeChallenge);
    const pageUrl = authorizeUrl.toString();

    const opened = await options.openBrowser(pageUrl);
    options.onAuthorizeUrl?.(pageUrl, opened);

    const timedOut = new Promise<{ error: Error }>((resolve) => {
      timer = setTimeout(
        () => resolve({ error: new Error(`Timed out after ${Math.round(timeoutMs / 1000)} seconds waiting for the browser sign-in. Run \`thonnas login --web\` again.`) }),
        timeoutMs,
      );
    });
    const settled = await Promise.race([outcome, timedOut]);
    if ('error' in settled) throw settled.error;
    return settled.result;
  } finally {
    if (timer) clearTimeout(timer);
    // Let the answer to the browser leave before the sockets are cut
    await new Promise<void>((resolve) => setImmediate(resolve));
    server.close();
    server.closeAllConnections?.();
  }
}

