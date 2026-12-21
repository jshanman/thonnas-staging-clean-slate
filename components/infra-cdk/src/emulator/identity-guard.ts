// @intent Refuse to deploy unless the endpoint is the local AWS Emulator and answers as its own identity
import { readFileSync } from 'node:fs';
import https from 'node:https';
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';
import { EMULATOR_ACCOUNT_ID, EmulatorSettings } from './emulator-config';

export interface CallerIdentity {
  Account?: string;
  Arn?: string;
}

export type HealthProbe = (endpoint: string, caPem: string) => Promise<void>;
export type IdentityFetcher = () => Promise<CallerIdentity>;

export class EmulatorGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmulatorGuardError';
  }
}

// @intent Call the emulator health route over TLS with its own CA and a short timeout
export const probeEmulatorHealth: HealthProbe = (endpoint, caPem) =>
  new Promise<void>((resolve, reject) => {
    const url = new URL('/__admin/health', endpoint);
    const request = https.request(url, { method: 'GET', ca: caPem, timeout: 5000 }, (response) => {
      response.resume();
      if (response.statusCode === 200) resolve();
      else reject(new Error(`health route returned HTTP ${response.statusCode}`));
    });
    request.on('timeout', () => request.destroy(new Error('timed out after 5s')));
    request.on('error', reject);
    request.end();
  });

// @intent Pin the STS client to the emulator endpoint explicitly instead of trusting env redirection
export const stsIdentityFetcher =
  (settings: EmulatorSettings): IdentityFetcher =>
  async () => {
    const sts = new STSClient({ endpoint: settings.endpoint, region: settings.region });
    const identity = await sts.send(new GetCallerIdentityCommand({}));
    return { Account: identity.Account, Arn: identity.Arn };
  };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Confirm the emulator is reachable and identifies as account 000000000000 / user/emulator.
 * Throws EmulatorGuardError before any deploy otherwise. Only the configured loopback
 * endpoint is ever contacted.
 */
export async function assertEmulatorIdentity(
  settings: EmulatorSettings,
  deps: { probe?: HealthProbe; fetchIdentity?: IdentityFetcher; readCa?: () => string } = {},
): Promise<CallerIdentity> {
  const probe = deps.probe ?? probeEmulatorHealth;
  const fetchIdentity = deps.fetchIdentity ?? stsIdentityFetcher(settings);
  const readCa = deps.readCa ?? (() => readFileSync(settings.caBundle, 'utf8'));

  let caPem: string;
  try {
    caPem = readCa();
  } catch (error) {
    throw new EmulatorGuardError(
      `Cannot read the emulator CA bundle at ${settings.caBundle} (${messageOf(error)}). Start the emulator so it regenerates its files. No deploy was started.`,
    );
  }

  try {
    await probe(settings.endpoint, caPem);
  } catch (error) {
    throw new EmulatorGuardError(
      `The AWS Emulator is not reachable at ${settings.endpoint} (${messageOf(error)}). ` +
        'Start it (components/infra-aws-emulator/scripts/start.development.sh) and source its endpoint.env. ' +
        'Nothing was sent to real AWS, and no fallback endpoint is used.',
    );
  }

  let identity: CallerIdentity;
  try {
    identity = await fetchIdentity();
  } catch (error) {
    throw new EmulatorGuardError(
      `Could not verify the emulator identity at ${settings.endpoint}: ${messageOf(error)}. No deploy was started.`,
    );
  }

  const isEmulator = identity.Account === EMULATOR_ACCOUNT_ID && /:user\/emulator$/.test(identity.Arn ?? '');
  if (!isEmulator) {
    throw new EmulatorGuardError(
      `Refusing to continue: ${settings.endpoint} identified itself as account ${identity.Account ?? 'unknown'} ` +
        `(${identity.Arn ?? 'no ARN'}), not the AWS Emulator (account ${EMULATOR_ACCOUNT_ID}, user/emulator). No deploy was started.`,
    );
  }
  return identity;
}

