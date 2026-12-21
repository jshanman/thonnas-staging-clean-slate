import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ErrorObject } from 'ajv';
import type { ThonnasConfigFile, ThonnasSecretsFile } from '../types';
import {
  getConfigValidator,
  getSecretsValidator,
  getInfraValidator,
  getPackageValidator,
  getDbValidator,
} from './schema-loader';
import { getRequestProjectRoot } from '../utils/request-context';

// @intent Read and parse JSON helper with helpful error messaging
const loadJson = async <T>(filePath: string): Promise<T> => {
  try {
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new Error(`Failed to parse JSON file at ${filePath}: ${(error as Error).message}`);
  }
};

// @intent Present AJV validation errors in a friendly multi-line string; avoid showing params.type as "found" (AJV uses params.type for expected type).
function formatErrors(errors?: ErrorObject[] | null): string {
  return (errors ?? [])
    .map((err) => {
      const pathPart = err.instancePath || '/';
      const msg = err.message ?? '';
      const params = err.params as Record<string, unknown> | undefined;
      let detail = msg;
      if (params && typeof params === 'object') {
        // Only append allowedValues; do not append params.type (AJV uses it for expected type, not actual)
        if ('allowedValues' in params && Array.isArray(params.allowedValues)) {
          detail += ` (allowed: ${params.allowedValues.join(', ')})`;
        }
      }
      return `${pathPart} ${detail}`.trim();
    })
    .join('\n');
}

function relativePathForError(filePath: string): string {
  const base = getRequestProjectRoot() ?? process.cwd();
  return path.relative(base, filePath);
}

// @intent Validate a thonnas-config.json file against the schema
export const validateConfigFile = async (filePath: string): Promise<void> => {
  const validator = await getConfigValidator();
  const data = await loadJson<ThonnasConfigFile>(filePath);
  const valid = validator(data);
  if (!valid) {
    const relativePath = relativePathForError(filePath);
    const errors = formatErrors(validator.errors);
    throw new Error(`Config metadata invalid (${relativePath}):\n${errors}`);
  }
};

// @intent Validate a thonnas-secrets.json file against the schema
export const validateSecretsFile = async (filePath: string): Promise<void> => {
  const validator = await getSecretsValidator();
  const data = await loadJson<ThonnasSecretsFile>(filePath);
  const valid = validator(data);
  if (!valid) {
    const relativePath = relativePathForError(filePath);
    const errors = formatErrors(validator.errors);
    throw new Error(`Secrets metadata invalid (${relativePath}):\n${errors}`);
  }
};

// @intent Validate a thonnas-infra.json file against the schema
export const validateInfraFile = async (filePath: string): Promise<void> => {
  const validator = await getInfraValidator();
  const data = await loadJson<Record<string, unknown>>(filePath);
  const valid = validator(data);
  if (!valid) {
    const relativePath = relativePathForError(filePath);
    const errors = formatErrors(validator.errors);
    throw new Error(`Infra metadata invalid (${relativePath}):\n${errors}`);
  }
};

/** Options for validateAllInfraFiles */
export interface ValidateAllInfraFilesOptions {
  /** Base path for relative file display in errors (default: request project root or cwd) */
  baseDir?: string;
}

// @intent Validate every thonnas-infra.json in the project and throw once with all invalid files and schema errors
export const validateAllInfraFiles = async (
  filePaths: string[],
  options: ValidateAllInfraFilesOptions = {},
): Promise<void> => {
  const baseDir = options.baseDir ?? getRequestProjectRoot() ?? process.cwd();
  const failures: { relativePath: string; message: string }[] = [];

  for (const filePath of filePaths) {
    try {
      await validateInfraFile(filePath);
    } catch (err) {
      const relativePath = path.relative(baseDir, filePath);
      const message = err instanceof Error ? err.message : String(err);
      failures.push({ relativePath, message });
    }
  }

  if (failures.length === 0) return;

  const lines = [
    'One or more thonnas-infra.json files are invalid. Fix the following and re-run:',
    '',
    ...failures.flatMap((f) => {
      // Show schema error lines only (skip the "Infra metadata invalid (path):" prefix when we already show path)
      const schemaErrors = f.message.includes('\n')
        ? f.message.slice(f.message.indexOf('\n') + 1).trim()
        : f.message;
      return [
        `  ${f.relativePath}:`,
        ...schemaErrors.split('\n').map((line) => `    ${line.trim()}`),
        '',
      ];
    }),
  ];
  throw new Error(lines.join('\n').trimEnd());
};

// @intent Validate a thonnas-package.json file against the schema
export const validatePackageFile = async (filePath: string): Promise<void> => {
  const validator = await getPackageValidator();
  const data = await loadJson<Record<string, unknown>>(filePath);
  const valid = validator(data);
  if (!valid) {
    const relativePath = relativePathForError(filePath);
    const errors = formatErrors(validator.errors);
    throw new Error(`Package metadata invalid (${relativePath}):\n${errors}`);
  }
};

// @intent Validate a thonnas-db.json file against the schema
export const validateDbFile = async (filePath: string): Promise<void> => {
  const validator = await getDbValidator();
  const data = await loadJson<Record<string, unknown>>(filePath);
  const valid = validator(data);
  if (!valid) {
    const relativePath = relativePathForError(filePath);
    const errors = formatErrors(validator.errors);
    throw new Error(`DB metadata invalid (${relativePath}):\n${errors}`);
  }
};

export { validateEventsFile } from './events-claims';


