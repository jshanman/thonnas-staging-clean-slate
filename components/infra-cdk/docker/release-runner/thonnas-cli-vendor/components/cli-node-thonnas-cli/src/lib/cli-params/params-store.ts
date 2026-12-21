/**
 * The user-level params file `~/.thonnas/params.json`, next to the login token. It keeps what the marketplace delivers to a signed-in CLI
 * at login and on refresh (gates today, any other flag or param later) as named sections, so a new kind of param needs no new file. Each
 * section is written and validated by its own owner; this store only keeps them, for the one registry they were decided for. Nothing
 * personal is stored (FEAT-005 AC-9.6): the owner of a section passes in plain data only. Writes are atomic; missing, unreadable or
 * malformed means "nothing stored", and a failed write never fails a command.
 *
 * @usecase MonetizationFeatureGate@1.0.0
 */

import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { Logger } from '../logger';
import { normalizeRegistryUrl } from '../project-link/project-link-store';

export const PARAMS_FILE = 'params.json';

interface ParamsFile {
  registryUrl: string;
  sections: Record<string, unknown>;
}

function isParamsFile(value: unknown): value is ParamsFile {
  const v = value as Partial<ParamsFile> | null;
  return !!v && typeof v === 'object' && typeof v.registryUrl === 'string' && !!v.sections && typeof v.sections === 'object' && !Array.isArray(v.sections);
}

// @intent The user-level params file; `home` is only for tests
export class ParamsStore {
  static getFilePath(home: string = os.homedir()): string {
    return path.join(home, '.thonnas', PARAMS_FILE);
  }

  // @intent The whole file when it is well formed and made for this registry, else null
  private static async load(registryUrl: string, home?: string): Promise<ParamsFile | null> {
    const file = ParamsStore.getFilePath(home);
    try {
      if (!(await fs.pathExists(file))) return null;
      const parsed: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!isParamsFile(parsed)) {
        Logger.debug(`Ignoring malformed params file at ${file}`);
        return null;
      }
      return normalizeRegistryUrl(parsed.registryUrl) === normalizeRegistryUrl(registryUrl) ? parsed : null;
    } catch (error: unknown) {
      Logger.debug(`Could not read params file at ${file}: ${(error as Error).message}`);
      return null;
    }
  }

  // A section the validator rejects is "nothing stored"
  // @intent Read one section for this registry
  static async readSection<T>(name: string, registryUrl: string, validate: (value: unknown) => T | null, home?: string): Promise<T | null> {
    const loaded = await ParamsStore.load(registryUrl, home);
    return loaded && name in loaded.sections ? validate(loaded.sections[name]) : null;
  }

  // Params of another registry are dropped: they were decided for someone else
  // @intent Replace one section and keep the others
  static async writeSection(name: string, registryUrl: string, value: unknown, home?: string): Promise<void> {
    const file = ParamsStore.getFilePath(home);
    const tmp = `${file}.${process.pid}.tmp`;
    const kept = (await ParamsStore.load(registryUrl, home))?.sections ?? {};
    const body: ParamsFile = { registryUrl: normalizeRegistryUrl(registryUrl), sections: { ...kept, [name]: value } };
    try {
      await fs.ensureDir(path.dirname(file));
      await fs.writeFile(tmp, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
      await fs.move(tmp, file, { overwrite: true });
    } catch (error: unknown) {
      Logger.debug(`Could not store params at ${file}: ${(error as Error).message}`);
    } finally {
      await fs.remove(tmp).catch(() => undefined);
    }
  }

  // @intent Remove one section and keep the others of the same registry
  static async removeSection(name: string, registryUrl: string, home?: string): Promise<void> {
    const loaded = await ParamsStore.load(registryUrl, home);
    if (!loaded || !(name in loaded.sections)) return;
    const rest = { ...loaded.sections };
    delete rest[name];
    const file = ParamsStore.getFilePath(home);
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      await fs.writeFile(tmp, `${JSON.stringify({ registryUrl: loaded.registryUrl, sections: rest }, null, 2)}\n`, 'utf8');
      await fs.move(tmp, file, { overwrite: true });
    } catch (error: unknown) {
      Logger.debug(`Could not update params at ${file}: ${(error as Error).message}`);
    } finally {
      await fs.remove(tmp).catch(() => undefined);
    }
  }

  // @intent Logout: nothing delivered to a signed-in CLI stays behind
  static async clear(home?: string): Promise<void> {
    await fs.remove(ParamsStore.getFilePath(home)).catch(() => undefined);
  }
}

