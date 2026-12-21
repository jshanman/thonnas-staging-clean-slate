import * as fs from 'fs-extra';
import * as path from 'path';
import { InstanceRegistryError } from '../errors';
import { withMachineLock, MachineLockOptions } from '../lock-manager';
import { Logger } from '../logger';
import { getThonnasHome } from './home';
import { InstanceRegistry, REGISTRY_SCHEMA_VERSION } from './types';

export const REGISTRY_FILE = 'instances.json';
export const REGISTRY_LOCK = 'instances.lock';

// @intent A fresh registry; also what a missing file means
export function emptyRegistry(): InstanceRegistry {
  return { schema_version: REGISTRY_SCHEMA_VERSION, instances: {} };
}

function isRegistry(value: unknown): value is InstanceRegistry {
  const v = value as Partial<InstanceRegistry> | null;
  return (
    !!v &&
    typeof v === 'object' &&
    typeof v.schema_version === 'number' &&
    !!v.instances &&
    typeof v.instances === 'object' &&
    !Array.isArray(v.instances)
  );
}

/**
 * Machine-wide registry file with atomic writes, a .bak copy and a cross-process lock.
 *
 * @usecase LocalInstanceIsolation
 */
export class InstanceRegistryStore {
  constructor(private readonly home: string = getThonnasHome()) {}

  get filePath(): string {
    return path.join(this.home, REGISTRY_FILE);
  }

  get lockPath(): string {
    return path.join(this.home, REGISTRY_LOCK);
  }

  // @intent Missing file is an empty registry; unreadable or newer-schema files fail loudly (never silently reset)
  async load(): Promise<InstanceRegistry> {
    const file = this.filePath;
    if (!(await fs.pathExists(file))) return emptyRegistry();
    let raw: string;
    try {
      raw = await fs.readFile(file, 'utf8');
    } catch (error: unknown) {
      throw new InstanceRegistryError(file, `could not be read (${(error as NodeJS.ErrnoException).code ?? (error as Error).message})`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error: unknown) {
      throw new InstanceRegistryError(file, `is not valid JSON (${(error as Error).message})`);
    }
    if (!isRegistry(parsed)) {
      throw new InstanceRegistryError(file, 'unexpected structure (expected schema_version and instances)');
    }
    if (parsed.schema_version > REGISTRY_SCHEMA_VERSION) {
      throw new InstanceRegistryError(
        file,
        `written by a newer thonnas (schema_version ${parsed.schema_version}); upgrade thonnas to use it`,
      );
    }
    return parsed;
  }

  // @intent Write via temp file then move so a crash never leaves a half-written registry; keep the previous copy as .bak
  async save(registry: InstanceRegistry): Promise<void> {
    const file = this.filePath;
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      await fs.ensureDir(this.home);
      if (await fs.pathExists(file)) {
        await fs.copy(file, `${file}.bak`, { overwrite: true });
      }
      await fs.writeFile(tmp, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
      await fs.move(tmp, file, { overwrite: true });
    } catch (error: unknown) {
      await fs.remove(tmp).catch(() => undefined);
      Logger.debug(`Could not write instance registry ${file}: ${(error as Error).message}`);
      throw new InstanceRegistryError(file, `could not be written (${(error as Error).message})`);
    }
  }

  // @intent Serialize read-modify-write across processes
  async withLock<T>(fn: () => Promise<T>, options?: MachineLockOptions): Promise<T> {
    try {
      await fs.ensureDir(this.home);
    } catch (error: unknown) {
      throw new InstanceRegistryError(this.home, `could not be created (${(error as NodeJS.ErrnoException).code ?? (error as Error).message})`);
    }
    return withMachineLock(this.lockPath, fn, options);
  }
}

