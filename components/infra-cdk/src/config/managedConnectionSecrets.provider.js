'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createSecretsProvider, candidateSecretIds } = require('./awsSecretsManager.provider.js');

// @intent Same mapping generate-endpoints.ts uses (kept in sync manually -- both live in this
// component) from a managed-infra strategy key to the secret "kind" the real CDK-provisioned
// resource's credentials are stored under (resolve-strategies.ts's defaultManagedSecretName).
const MANAGED_STRATEGY_SECRET_KIND = {
  'infra.db.relational': 'postgres',
  'infra.db.document': 'docdb',
  'infra.cache.keyvalue': 'redis',
};

const RESERVED_KEYS = new Set([
  'thonnasInfraVersion',
  'version',
  'default',
  'strategies',
  'endpoints',
  'derivations',
  'domain',
  'environments',
]);

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return undefined;
  }
}

// @intent Minimal mirror of generate-endpoints.ts's splitInfra/selectBlockForEnv -- only the
// `strategies` field is needed here, not endpoints/derivations.
function strategiesForEnv(raw, env) {
  if (!raw || typeof raw !== 'object') return undefined;
  const defaultStrategies =
    raw.default && typeof raw.default === 'object' ? raw.default.strategies : raw.strategies;
  const envBlock = raw.environments && typeof raw.environments === 'object' ? raw.environments[env] : undefined;
  const envBlockStrategies = envBlock && typeof envBlock === 'object' ? envBlock.strategies : undefined;
  // Legacy: a top-level key named after the env (e.g. "staging": { "strategies": {...} })
  const topLevelEnvValue = !RESERVED_KEYS.has(env) ? raw[env] : undefined;
  const topLevelStrategies =
    topLevelEnvValue && typeof topLevelEnvValue === 'object'
      ? (topLevelEnvValue.strategies ?? topLevelEnvValue)
      : undefined;
  return envBlockStrategies ?? topLevelStrategies ?? defaultStrategies;
}

function findManagedSecretKind(strategies) {
  if (!strategies || typeof strategies !== 'object') return undefined;
  for (const value of Object.values(strategies)) {
    const key = value && typeof value === 'object' ? value.key : undefined;
    if (typeof key === 'string' && MANAGED_STRATEGY_SECRET_KIND[key]) {
      return MANAGED_STRATEGY_SECRET_KIND[key];
    }
  }
  return undefined;
}

// @intent "dbt-mongo" -> "DBT_MONGO"
function componentKeyUpperSnake(componentKey) {
  return String(componentKey || '').toUpperCase().replace(/-/g, '_');
}

// @intent Secret export name this request is for, if it's exactly this component's own
// managed-credential username/password export (never a sibling like `*_READONLY_USERNAME`,
// which has no counterpart in the managed secret).
function managedCredentialField(componentKey, secretName) {
  const prefix = componentKeyUpperSnake(componentKey);
  if (secretName === `${prefix}_USERNAME`) return 'username';
  if (secretName === `${prefix}_PASSWORD`) return 'password';
  return undefined;
}

function loadComponentInfra(componentDir) {
  if (!componentDir) return undefined;
  return (
    readJson(path.join(componentDir, 'generated', 'thonnas-infra.generated.json')) ??
    readJson(path.join(componentDir, 'thonnas-infra.json'))
  );
}

/**
 * @intent Secret export like DBT_MONGO_USERNAME/PASSWORD never names infra-cdk, AWS or
 * DocumentDB -- it's an ordinary generated secret (see thonnas-secrets.json's own schema). This
 * provider is what lets that stay true: it answers *only* a component's own managed-credential
 * username/password requests, by resolving the real managed-connection secret infra-cdk already
 * created (same lookup generate-endpoints.ts's resolverModule path uses), and falls through
 * (returns undefined) for everything else -- including a component with no managed strategy for
 * this env (local/dev), and sibling secrets like *_READONLY_USERNAME that have no managed
 * counterpart. Registered at a higher priority than the plain name-based aws-secrets-manager
 * provider (same component, see thonnas-package.json's secrets_provider array), so it gets first
 * look, and the plain provider (or self-generation) still handles everything it declines.
 */
const createManagedConnectionSecretsProvider = ({ projectRoot } = {}) => {
  const plainProvider = createSecretsProvider();
  return {
    id: 'infra-cdk-managed-connection',
    priority: 150,
    supportsEnv: (env) => plainProvider.supportsEnv(env),
    async resolve(request) {
      const { componentKey, secretName, env, componentDir } = request;
      const field = managedCredentialField(componentKey, secretName);
      if (!field) return undefined;
      const dir = componentDir || (projectRoot ? path.join(projectRoot, 'components', componentKey) : undefined);
      const raw = loadComponentInfra(dir);
      const kind = findManagedSecretKind(strategiesForEnv(raw, env));
      if (!kind) return undefined;
      const value = await plainProvider.resolve({ ...request, secretName: kind });
      if (!value || typeof value !== 'object') return undefined;
      return typeof value[field] === 'string' ? value[field] : undefined;
    },
    // @intent Presence-only check mirrors resolve's field logic without reading the value
    async exists(request) {
      const { componentKey, secretName, env, componentDir } = request;
      const field = managedCredentialField(componentKey, secretName);
      if (!field) return false;
      const dir = componentDir || (projectRoot ? path.join(projectRoot, 'components', componentKey) : undefined);
      const raw = loadComponentInfra(dir);
      const kind = findManagedSecretKind(strategiesForEnv(raw, env));
      if (!kind) return false;
      if (typeof plainProvider.exists === 'function') {
        return plainProvider.exists({ ...request, secretName: kind });
      }
      const value = await plainProvider.resolve({ ...request, secretName: kind });
      return Boolean(value && typeof value === 'object' && typeof value[field] === 'string');
    },
    // @intent This provider never stores/deletes -- the real managed secret is owned by whatever
    // CDK stack created it (DocDbStack, RdsStack, ...), never by a secret-export's own store/delete.
  };
};

module.exports = {
  createManagedConnectionSecretsProvider,
  candidateSecretIds,
  // @intent Exported for unit tests only (pure helpers, no AWS calls)
  strategiesForEnv,
  findManagedSecretKind,
  managedCredentialField,
};

