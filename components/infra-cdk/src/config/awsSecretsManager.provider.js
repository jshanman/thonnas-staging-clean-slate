'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  SecretsManagerClient,
  GetSecretValueCommand,
  DescribeSecretCommand,
  CreateSecretCommand,
  PutSecretValueCommand,
  DeleteSecretCommand,
} = require('@aws-sdk/client-secrets-manager');

// @intent Resolve region from env, then ~/.aws/config [default] so aws configure is enough
function resolveRegion() {
  if (process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION) {
    return process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
  }
  const configPath =
    process.env.AWS_CONFIG_FILE ||
    path.join(process.env.HOME || process.env.USERPROFILE || '', '.aws', 'config');
  try {
    const content = fs.readFileSync(configPath, 'utf-8');
    const match = content.match(/(?:^|\n)\[default\]\s*\n(?:[^\[]*\n)*\s*region\s*=\s*(\S+)/);
    return match ? match[1].trim() : undefined;
  } catch {
    return undefined;
  }
}

// @intent Fall back to reading the project's own thonnas-package.json "name" when
// THONNAS_PROJECT_NAME isn't set on process.env -- confirmed live (FEAT-013 Phase 3.6's own
// re-proof) that a managed-strategy secret lookup silently falls through to "no candidate
// resolved" whenever a caller spawns this derivation script without that var, even though
// thonnas-cli's own resolveThonnasProjectName() already has this exact fallback for other
// callers. This file stays standalone (no AWS/CDK knowledge in the consuming component, no
// dependency on thonnas-cli's own TS utils), so it mirrors that fallback locally instead of
// importing it.
function projectNameFromPackageJson() {
  const root = (process.env.THONNAS_PROJECT_ROOT || '').trim();
  const candidateDirs = [];
  if (root) candidateDirs.push(root);
  // Walk up from cwd looking for the project's own thonnas-package.json (package_type: "project")
  let dir = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    candidateDirs.push(dir);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const candidateDir of candidateDirs) {
    try {
      const raw = fs.readFileSync(path.join(candidateDir, 'thonnas-package.json'), 'utf-8');
      const pkg = JSON.parse(raw);
      if (pkg?.thonnas?.package_type === 'project' && typeof pkg.name === 'string') {
        return pkg.name;
      }
    } catch {
      // not found here; try the next candidate
    }
  }
  return '';
}

// @intent Sanitize project key the same way DocDbStack / defaultManagedSecretName does
function projectPrefix() {
  const raw = (process.env.THONNAS_PROJECT_NAME || projectNameFromPackageJson() || '').trim().toLowerCase();
  if (!raw) return '';
  return raw.replace(/[^a-z0-9-_]/g, '').slice(0, 32);
}

// @intent Same sanitization as infra-cdk's sanitizeDeploySlug (lowercase, hyphens, max 32) so CLI and stacks agree
function deploySlugSegment(explicit) {
  const raw = String(explicit || process.env.THONNAS_DEPLOY_SLUG || '').trim().toLowerCase();
  if (!raw) return '';
  return raw.replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 32);
}

// @intent Credentials a managed data store stack creates for itself (see defaultManagedSecretName). A slugged deployment must
// never read the env's copy of these: it would connect the preview to the env's own database.
const MANAGED_SECRET_KINDS = new Set(['postgres', 'docdb', 'redis', 'search']);

// @intent Candidate SecretIds: full path, project-prefixed, then legacy shapes.
// A deploy slug namespaces secrets as {project}/{env}/{slug}/{component}/{name}. Those names are tried first, then the
// env's own (unslugged) names, so a preview inherits the env's secrets and a slug-named secret overrides one of them.
// `ownNamespaceOnly` (and every managed data store credential) turns the inheritance off. Writes and deletes always use
// the first candidate, so they never touch the env's secrets from a slugged deployment.
function candidateSecretIds({ componentKey, secretName, env, deploySlug, ownNamespaceOnly }) {
  const name = String(secretName || '').trim();
  const component = String(componentKey || '').trim();
  const envKey = String(env || '').trim();
  const proj = projectPrefix();
  const slug = deploySlugSegment(deploySlug);
  const out = [];
  const push = (id) => {
    if (id && !out.includes(id)) out.push(id);
  };
  if (name.includes('/')) {
    push(name);
    if (proj && !name.startsWith(`${proj}/`)) push(`${proj}/${name}`);
  } else if (slug) {
    if (envKey && component && name) {
      if (proj) push(`${proj}/${envKey}/${slug}/${component}/${name}`);
      push(`${envKey}/${slug}/${component}/${name}`);
      if (!ownNamespaceOnly && !MANAGED_SECRET_KINDS.has(name)) {
        if (proj) push(`${proj}/${envKey}/${component}/${name}`);
        push(`${envKey}/${component}/${name}`);
      }
    }
  } else {
    if (proj && envKey && component && name) push(`${proj}/${envKey}/${component}/${name}`);
    if (envKey && component && name) push(`${envKey}/${component}/${name}`);
    if (component && envKey && name) push(`${component}/${envKey}/${name}`);
  }
  return out;
}

// @intent FEAT-018 P11: a read that fails for any reason other than "not found" must degrade the provider (with a hint), not read as missing
function degraded(message, hint) {
  const err = new Error(message);
  err.degradesProvider = true;
  err.hint = hint;
  return err;
}

const LOCAL_ENV = (env) => env === 'development' || env === 'local' || String(env || '').startsWith('feature/') || String(env || '').startsWith('ephemeral/');
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function isLoopbackEndpoint(endpoint) {
  try {
    return LOOPBACK_HOSTS.has(new URL(endpoint).hostname);
  } catch {
    return false;
  }
}

// @intent Selected for a local env, plaintext secrets must not go to a non-loopback http endpoint (AWS_ENDPOINT_URL / LOCALSTACK_URL could point anywhere)
function endpointProblem(endpoint, env) {
  if (!endpoint || !LOCAL_ENV(env)) return undefined;
  try {
    const url = new URL(endpoint);
    if (url.protocol === 'https:' || LOOPBACK_HOSTS.has(url.hostname)) return undefined;
    return `Refusing to send local-environment secrets over plain http to non-loopback host "${url.hostname}". Use a loopback endpoint or https.`;
  } catch {
    return `The secrets endpoint "${endpoint}" is not a valid URL.`;
  }
}

function readFailure(error, secretId) {
  const name = error?.name || 'error';
  const credentials = /Credential|ExpiredToken|UnrecognizedClient|InvalidClientToken|AccessDenied/i.test(name);
  return degraded(
    `[aws-secrets-manager] Reading ${secretId} failed: ${name}.`,
    credentials
      ? 'AWS credentials are missing, expired or not allowed to read this secret. Run `aws sso login` or `aws configure` (or fix the role), then retry.'
      : `AWS Secrets Manager could not be read (${name}). Check the region, endpoint and network, then retry.`,
  );
}

async function getSecretByCandidates(client, candidates) {
  for (const [index, secretId] of candidates.entries()) {
    try {
      const response = await client.send(new GetSecretValueCommand({ SecretId: secretId }));
      if (response.SecretString) {
        return parseSecretString(response.SecretString);
      }
      if (response.SecretBinary) {
        return Buffer.from(response.SecretBinary).toString('utf-8');
      }
    } catch (error) {
      if (error?.name === 'ResourceNotFoundException') continue;
      // @intent A scoped IAM policy answers AccessDenied for a MISSING secret outside its prefix, so on the legacy candidate shapes it means "not here".
      // On the first (canonical) candidate it is a real credential or policy problem.
      if (index > 0 && error?.name === 'AccessDeniedException') continue;
      throw readFailure(error, secretId);
    }
  }
  return undefined;
}

// @intent Presence via DescribeSecret (metadata only), so a pre-merge role needs no permission to read secret values; same candidate rules as getSecretByCandidates
async function secretExists(client, candidates) {
  for (const [index, secretId] of candidates.entries()) {
    try {
      await client.send(new DescribeSecretCommand({ SecretId: secretId }));
      return true;
    } catch (error) {
      if (error?.name === 'ResourceNotFoundException') continue;
      if (index > 0 && error?.name === 'AccessDeniedException') continue;
      throw readFailure(error, secretId);
    }
  }
  return false;
}

// @intent Store/resolve beta+ secrets in AWS Secrets Manager using the host credential chain
const createSecretsProvider = () => {
  const endpoint =
    process.env.AWS_SECRETS_MANAGER_ENDPOINT ||
    process.env.AWS_ENDPOINT_URL ||
    process.env.LOCALSTACK_ENDPOINT ||
    process.env.LOCALSTACK_URL ||
    undefined;
  // @intent A loopback endpoint is an emulator: a region default and static test credentials are enough when nothing else is configured
  const loopback = endpoint ? isLoopbackEndpoint(endpoint) : false;
  const region = resolveRegion() || (loopback ? 'us-east-1' : undefined);
  if (!region) {
    return createDisabledProvider();
  }
  const useTestCredentials = loopback && !process.env.AWS_ACCESS_KEY_ID && !process.env.AWS_PROFILE;
  const client = new SecretsManagerClient({
    region,
    ...(endpoint ? { endpoint } : {}),
    ...(useTestCredentials ? { credentials: { accessKeyId: 'test', secretAccessKey: 'test' } } : {}),
  });
  const guard = (env) => {
    const problem = endpointProblem(endpoint, env);
    if (problem) throw degraded(`[aws-secrets-manager] ${problem}`, problem);
  };
  return {
    id: 'aws-secrets-manager',
    priority: 100,
    supportsEnv: (env) => env !== 'development' && env !== 'local',
    async resolve(args) {
      guard(args.env);
      return getSecretByCandidates(client, candidateSecretIds(args));
    },
    async exists(args) {
      guard(args.env);
      return secretExists(client, candidateSecretIds(args));
    },
    async store({ componentKey, secretName, env, value, deploySlug }) {
      guard(env);
      const secretId = candidateSecretIds({ componentKey, secretName, env, deploySlug })[0];
      if (!secretId) throw new Error('aws-secrets-manager store requires componentKey, env, and secretName');
      await putSecret(client, secretId, value);
    },
    async delete({ componentKey, secretName, env, deploySlug }) {
      guard(env);
      const secretId = candidateSecretIds({ componentKey, secretName, env, deploySlug })[0];
      if (!secretId) return;
      try {
        await client.send(
          new DeleteSecretCommand({
            SecretId: secretId,
            ForceDeleteWithoutRecovery: true,
          }),
        );
      } catch (error) {
        if (error?.name !== 'ResourceNotFoundException') throw error;
      }
    },
  };
};

const createDisabledProvider = () => ({
  id: 'aws-secrets-manager',
  priority: 100,
  supportsEnv: () => false,
  // @intent Selected but not configured (no region): unavailable with a real hint, never silently "missing" (AC-6.11)
  available: async () => false,
  resolve: async () => undefined,
  activationHint() {
    return 'Run `aws configure` and set a default region, or export AWS_REGION (then retry). For a local emulator also set AWS_ENDPOINT_URL to a loopback address.';
  },
});

const parseSecretString = (secretString) => {
  try {
    const parsed = JSON.parse(secretString);
    if (typeof parsed === 'string') {
      return parsed;
    }
    if (parsed && typeof parsed.value === 'string') {
      return parsed.value;
    }
    // @intent Return DocDB/RDS JSON so config resolve can map host/username/password fields
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
  } catch {
    // fall through
  }
  return secretString;
};

async function putSecret(client, secretId, value) {
  const secretString = typeof value === 'string' ? value : JSON.stringify(value);
  try {
    await client.send(
      new PutSecretValueCommand({
        SecretId: secretId,
        SecretString: secretString,
      }),
    );
  } catch (error) {
    if (error?.name === 'ResourceNotFoundException') {
      await client.send(
        new CreateSecretCommand({
          Name: secretId,
          SecretString: secretString,
        }),
      );
      return;
    }
    throw error;
  }
}

module.exports = {
  endpointProblem,
  createSecretsProvider,
  candidateSecretIds,
  secretExists,
};



