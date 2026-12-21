/**
 * A marketplace address written with `http://` answers every request with a redirect to `https://`. `fetch` follows a
 * 301 or 302 by turning a POST into a GET with no body, so the call arrives as "Cannot GET ..." and a login, a project
 * lookup or a deploy check fails for a reason that has nothing to do with the request.
 *
 * `keepMethodOnRedirect(fetch)` sends a request that carries a method other than GET/HEAD without following redirects,
 * and when the answer is a redirect to the same host over https, sends it once more there unchanged. Anything else
 * (another host, a downgrade to http, a second redirect) is returned as it is, so the token is never sent anywhere new.
 *
 * @usecase Project@1.0.0
 * @action link
 */

const REDIRECTS = [301, 302, 303, 307, 308];

// @intent Only an upgrade of the very same host and port-less address to https is followed; null means "do not follow"
export function sameHostHttpsTarget(from: string, location: string | null): string | null {
  if (!location) return null;
  try {
    const source = new URL(from);
    const target = new URL(location, source);
    if (target.protocol !== 'https:' || target.hostname.toLowerCase() !== source.hostname.toLowerCase()) return null;
    return target.toString();
  } catch {
    return null;
  }
}

// @intent Wrap a fetch so a write keeps its method, body and headers across the http-to-https redirect of its own host
export function keepMethodOnRedirect(doFetch: typeof fetch): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || typeof input !== 'string') return doFetch(input, init);
    const first = await doFetch(input, { ...init, redirect: 'manual' });
    if (!first || !REDIRECTS.includes(first.status)) return first;
    const target = sameHostHttpsTarget(input, first.headers?.get('location') ?? null);
    if (!target) return first;
    return doFetch(target, { ...init, redirect: 'manual' });
  }) as typeof fetch;
}

