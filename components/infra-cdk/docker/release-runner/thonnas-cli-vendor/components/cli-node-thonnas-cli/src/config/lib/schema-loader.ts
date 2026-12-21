import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import Ajv, { ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import { getRequestProjectRoot } from '../utils/request-context';

// @intent Check if running as Node.js SEA; schemas are bundled as assets when true
function isSea(): boolean {
  try {
    return require('node:sea').isSea();
  } catch {
    return false;
  }
}

// @intent Resolve schema paths relative to this module (CLI inlined config: dist/config/lib)
const moduleDir = __dirname;
const schemaDir = (() => {
  const candidates = [
    path.resolve(moduleDir, '../schemas'),
    path.resolve(moduleDir, '../../schemas'),
    path.resolve(moduleDir, '../../../schemas'),
  ];
  const match = candidates.find((candidate) => existsSync(candidate));
  return match ?? path.resolve(moduleDir, '../schemas');
})();

// @intent Load schema content; use bundled SEA assets when running as single executable
export async function readCliSchemaAsset(name: string): Promise<string> {
  if (isSea()) {
    try {
      const sea = require('node:sea');
      return sea.getAsset(name, 'utf8') as string;
    } catch (err) {
      throw new Error(`Schema ${name} not found in SEA assets: ${(err as Error).message}`);
    }
  }
  const primary = path.join(schemaDir, name);
  if (existsSync(primary)) return readFile(primary, 'utf-8');
  const projectRoot = getRequestProjectRoot();
  const fallbacks = [
    path.resolve(moduleDir, '../schemas', name),
    path.resolve(moduleDir, '../../schemas', name),
    ...(projectRoot
      ? [path.join(projectRoot, 'project', 'schemas', name), path.join(projectRoot, 'schemas', name)]
      : [path.resolve(process.cwd(), 'project/schemas', name), path.resolve(process.cwd(), 'schemas', name)]),
  ];
  for (const p of fallbacks) {
    if (existsSync(p)) return readFile(p, 'utf-8');
  }
  return readFile(primary, 'utf-8');
}

// @intent Instantiate a singleton AJV validator with JSON schema draft 7 support
const ajv = new Ajv({
  strict: true,
  allErrors: true,
  allowUnionTypes: true,
});
addFormats(ajv);

let configValidator: ValidateFunction | null = null;
let secretsValidator: ValidateFunction | null = null;
let infraValidator: ValidateFunction | null = null;
let packageValidator: ValidateFunction | null = null;
let dbValidator: ValidateFunction | null = null;
let eventsValidator: ValidateFunction | null = null;

// @intent Load and compile the thonnas-config schema
export const getConfigValidator = async (): Promise<ValidateFunction> => {
  if (configValidator) {
    return configValidator;
  }
  const schema = JSON.parse(await readCliSchemaAsset('thonnas-config.schema.json'));
  configValidator = ajv.compile(schema);
  return configValidator;
};

// @intent Load and compile the thonnas-secrets schema
export const getSecretsValidator = async (): Promise<ValidateFunction> => {
  if (secretsValidator) {
    return secretsValidator;
  }
  const schema = JSON.parse(await readCliSchemaAsset('thonnas-secrets.schema.json'));
  secretsValidator = ajv.compile(schema);
  return secretsValidator;
};

// @intent Load and compile the thonnas-infra schema
export const getInfraValidator = async (): Promise<ValidateFunction> => {
  if (infraValidator) {
    return infraValidator;
  }
  const schema = JSON.parse(await readCliSchemaAsset('thonnas-infra.schema.json'));
  infraValidator = ajv.compile(schema);
  return infraValidator;
};

// @intent Load and compile the thonnas-package schema
export const getPackageValidator = async (): Promise<ValidateFunction> => {
  if (packageValidator) {
    return packageValidator;
  }
  const schema = JSON.parse(await readCliSchemaAsset('thonnas-package.schema.json'));
  packageValidator = ajv.compile(schema);
  return packageValidator;
};

// @intent Load and compile the thonnas-db schema
export const getDbValidator = async (): Promise<ValidateFunction> => {
  if (dbValidator) {
    return dbValidator;
  }
  const schema = JSON.parse(await readCliSchemaAsset('thonnas-db.schema.json'));
  dbValidator = ajv.compile(schema);
  return dbValidator;
};

// @intent Load and compile the thonnas-events schema
export const getEventsValidator = async (): Promise<ValidateFunction> => {
  if (eventsValidator) {
    return eventsValidator;
  }
  const schema = JSON.parse(await readCliSchemaAsset('thonnas-events.schema.json'));
  eventsValidator = ajv.compile(schema);
  return eventsValidator;
};

let catalogIds: Set<string> | null = null;

// @intent Load Phase 1 catalog ids; do not fork a second commerce id map
export const getCatalogEventIds = async (): Promise<Set<string>> => {
  if (catalogIds) {
    return catalogIds;
  }
  const raw = JSON.parse(await readCliSchemaAsset('event-catalog-ids.json')) as string[];
  catalogIds = new Set(raw);
  return catalogIds;
};


