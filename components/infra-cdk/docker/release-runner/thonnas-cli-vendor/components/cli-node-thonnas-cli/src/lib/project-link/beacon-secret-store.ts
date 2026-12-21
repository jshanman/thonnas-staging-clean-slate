/**
 * The beacon secret of one project and environment (FEAT-010 phase 2; phase 3 hands it to the infra provider that runs the beacon). The
 * secret is minted once (32 random bytes, 43 URL-safe characters) and kept in `<root>/.thonnas/deployments/secrets.json` (gitignored, mode
 * 0600 where the OS supports it). The marketplace receives only its SHA-256 hash. The secret is never printed, logged or returned in a
 * result object; only `getOrCreate` hands it to code that must pass it on (the provider environment, phase 3).
 *
 * Losing the file is repaired by the next release: a new secret is minted and its hash replaces the claim.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import { createHash, randomBytes } from 'crypto';
import * as path from 'path';
import { deploymentsDir, readStateFile, writeStateFile } from './deployment-files';

interface SecretsFile {
  version: 1;
  secrets: Record<string, { secret: string; createdAt: string }>;
}

const isSecretsFile = (v: unknown): v is SecretsFile =>
  !!v && typeof v === 'object' && (v as SecretsFile).version === 1 && typeof (v as SecretsFile).secrets === 'object' && (v as SecretsFile).secrets !== null;

/** SHA-256 hex, the same function the marketplace applies (`hashSecret`). */
export function hashBeaconSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export class BeaconSecretStore {
  private readonly file: string;

  constructor(
    root: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.file = path.join(deploymentsDir(root), 'secrets.json');
  }

  private key(projectId: string, env: string): string {
    return `${projectId}:${env}`;
  }

  // @intent The stored secret for (project, env), or a new one on the first call
  getOrCreate(projectId: string, env: string): string {
    const data = readStateFile(this.file, isSecretsFile) ?? { version: 1 as const, secrets: {} };
    const existing = data.secrets[this.key(projectId, env)]?.secret;
    if (typeof existing === 'string' && existing.length >= 43) return existing;
    const secret = randomBytes(32).toString('base64url');
    data.secrets[this.key(projectId, env)] = { secret, createdAt: this.now().toISOString() };
    writeStateFile(this.file, data, 0o600);
    return secret;
  }

  // @intent The hash the marketplace stores, never the secret
  hashFor(projectId: string, env: string): string {
    return hashBeaconSecret(this.getOrCreate(projectId, env));
  }
}

