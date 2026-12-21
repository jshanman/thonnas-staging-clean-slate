import { createHash } from 'node:crypto';

// @intent FEAT-010 (US-10): deterministic names for the one-per-(project, production env) beacon. No secrets here.

export const BEACON_SECRET_ENV = 'THONNAS_BEACON_SECRET';
export const STATE_KEY = 'state.json';

/** Deployment ids end up inside the state object only, but keep them to a safe character set. */
export const assertSafeDeploymentId = (deploymentId: string): string => {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(deploymentId)) throw new Error('deployment id has unsupported characters');
  return deploymentId;
};

/** https everywhere; plain http only for loopback hosts (the Bearer secret must not travel in clear text). */
export const isAllowedRegistryUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return true;
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
};

const slug = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

const shortHash = (...parts: string[]): string =>
  createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 8);

/** SSM SecureString holding the beacon secret (the stack cannot own it; provision writes it, deprovision deletes it). */
export const beaconSecretParameterName = (project: string, env: string): string =>
  `/thonnas/${project}/${env}/beacon/secret`;

/** Base used for the function and log group names (<= 64 chars, unique per project and env). */
export const beaconBaseName = (project: string, env: string): string => {
  const readable = slug(`${project}-${env}`).slice(0, 36).replace(/-$/, '');
  return `thonnas-beacon-${readable}-${shortHash(project, env)}`;
};

export const beaconStackName = (project: string, env: string): string => {
  const pascal = `${project}-${env}`
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return `${pascal || 'Thonnas'}Beacon`;
};

export const beaconFunctionName = (project: string, env: string): string => beaconBaseName(project, env);

export const beaconLogGroupName = (project: string, env: string): string =>
  `/aws/lambda/${beaconFunctionName(project, env)}`;

/** Manifest bucket (S3 names: <= 63 chars, lowercase). */
export const beaconBucketName = (project: string, env: string, account: string, region: string): string => {
  const readable = slug(`${project}-${env}`).slice(0, 20).replace(/-$/, '');
  return `thonnas-beacon-${readable}-${shortHash(project, env, account, region)}-${account}`.slice(0, 63);
};

export const isProductionEnv = (env: string): boolean => env === 'production' || env === 'prod';

