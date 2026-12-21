import { isAllowedRegistryUrl } from './names';

// @intent FEAT-010 (AC-2.6, AC-12.2): the beacon's daily ping. Never throws, silent when the probe fails, and the secret
// travels only in the Authorization header (never in the body, a log line or an error).

export interface BeaconManifest {
  deployedAt: string;
  packages: Array<{ packageId: string; version: string }>;
}

export interface PostRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}

export interface PostResponse {
  status: number;
  body: unknown;
}

export interface HandlerDeps {
  /** true = healthy, false = every probed stack is gone; throw = the probe failed (handler stays silent). */
  probe: () => Promise<boolean>;
  post: (request: PostRequest) => Promise<PostResponse>;
  now: () => Date;
  /** BEACON_PROJECT_ID, BEACON_ENV, BEACON_DEPLOYMENT_ID, BEACON_REGISTRY_URL (non-secret). */
  env: Record<string, string | undefined>;
  timeoutMs?: number;
  /** Read only after an `unknown_deployment` answer. */
  readManifest?: () => Promise<BeaconManifest | undefined>;
  /** Secret source (SSM in the Lambda). Falls back to env.BEACON_SECRET for tests and local runs. */
  getSecret?: () => Promise<string | undefined>;
  log?: (message: string) => void;
}

export interface HandlerResult {
  /** Number of pings sent (0 = silent, 2 = healed after unknown_deployment). */
  pings: number;
  answer?: string;
  silent?: string;
}

export const DEFAULT_TIMEOUT_MS = 5000;
export const PING_PATH = '/api/v1/beacon/pings';

const withTimeout = <T>(work: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

const answerOf = (response: PostResponse): string | undefined => {
  const body = response.body as { status?: unknown } | undefined;
  return typeof body?.status === 'string' ? body.status : undefined;
};

export function createHandler(deps: HandlerDeps): () => Promise<HandlerResult> {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const log = deps.log ?? (() => undefined);

  return async function run(): Promise<HandlerResult> {
    try {
      const { BEACON_PROJECT_ID: projectId, BEACON_ENV: env, BEACON_DEPLOYMENT_ID: deploymentId, BEACON_REGISTRY_URL: registry } =
        deps.env;
      if (!projectId || !env || !deploymentId || !registry) {
        log('beacon: configuration incomplete, staying silent');
        return { pings: 0, silent: 'config' };
      }

      if (!isAllowedRegistryUrl(registry)) {
        log('beacon: registry URL must be https (http only for localhost), staying silent');
        return { pings: 0, silent: 'config' };
      }

      let healthy: boolean;
      try {
        healthy = await deps.probe();
      } catch (error) {
        log(`beacon: probe failed (${(error as { name?: string })?.name ?? 'error'}), staying silent`);
        return { pings: 0, silent: 'probe' };
      }

      let secret: string | undefined;
      try {
        secret = deps.getSecret ? await deps.getSecret() : deps.env.BEACON_SECRET;
      } catch {
        log('beacon: secret unavailable, staying silent');
        return { pings: 0, silent: 'secret' };
      }
      if (!secret) {
        log('beacon: secret unavailable, staying silent');
        return { pings: 0, silent: 'secret' };
      }

      const url = `${registry.replace(/\/+$/, '')}${PING_PATH}`;
      const send = async (manifest?: BeaconManifest): Promise<PostResponse> => {
        const body: Record<string, unknown> = { projectId, env, deploymentId, healthy };
        if (manifest) body.manifest = manifest;
        return withTimeout(
          deps.post({
            url,
            headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
            body: JSON.stringify(body),
            timeoutMs,
          }),
          timeoutMs + 250,
        );
      };

      let pings = 0;
      let answer: string | undefined;
      try {
        pings = 1;
        answer = answerOf(await send());
        if (answer === 'unknown_deployment' && deps.readManifest) {
          let manifest: BeaconManifest | undefined;
          try {
            manifest = await deps.readManifest();
          } catch {
            log('beacon: manifest unavailable');
          }
          if (manifest) {
            pings = 2;
            answer = answerOf(await send(manifest));
          }
        }
      } catch (error) {
        log(`beacon: ping not delivered (${(error as { name?: string })?.name ?? 'error'})`);
        return { pings, silent: 'post' };
      }
      log(`beacon: ping answered ${answer ?? 'unknown'} (healthy=${healthy})`);
      return { pings, answer };
    } catch {
      return { pings: 0, silent: 'unexpected' };
    }
  };
}

