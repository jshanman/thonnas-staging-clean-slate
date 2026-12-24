import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

// @intent Per-project record of which verify scripts the user has allowed to run, pinned by content hash

export const TRUST_FILE_RELATIVE = path.join('.thonnas', 'trusted-verify.json');

export type TrustRecord = Record<string, string>;

// @intent Stable identity: package directory relative to the project root plus the script path, forward slashes
export function trustKey(projectRoot: string, packageDir: string, script: string): string {
  const pkg = path.relative(projectRoot, packageDir).split(path.sep).join('/') || '.';
  return `${pkg}:${script.split(path.sep).join('/')}`;
}

// @intent Hash the script bytes so an edited script has to be trusted again
export async function hashScript(absPath: string): Promise<string | undefined> {
  try {
    return crypto.createHash('sha256').update(await fs.readFile(absPath)).digest('hex');
  } catch {
    return undefined;
  }
}

// @intent A trust file committed to git could have been written by the repo's author, not by this user
export function isTrustFileTrackedByGit(projectRoot: string): boolean {
  try {
    const result = spawnSync('git', ['ls-files', '--error-unmatch', '--', TRUST_FILE_RELATIVE.split(path.sep).join('/')], {
      cwd: projectRoot,
      stdio: 'ignore',
      windowsHide: true,
    });
    return result.status === 0;
  } catch {
    return false;
  }
}

// @intent A missing, corrupt or git-tracked trust file means nothing is trusted
export async function loadTrust(projectRoot: string): Promise<TrustRecord> {
  if (isTrustFileTrackedByGit(projectRoot)) return {};
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(path.join(projectRoot, TRUST_FILE_RELATIVE), 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const record: TrustRecord = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') record[k] = v;
    }
    return record;
  } catch {
    return {};
  }
}

export function isTrusted(record: TrustRecord, key: string, hash: string): boolean {
  return record[key] === hash;
}

// @intent Atomic write (temp file + rename) so a crash cannot leave a half-written trust file
export async function saveTrust(projectRoot: string, record: TrustRecord): Promise<void> {
  const target = path.join(projectRoot, TRUST_FILE_RELATIVE);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`);
  await fs.rename(tmp, target);
}

export async function trustScript(projectRoot: string, key: string, hash: string): Promise<void> {
  const record = await loadTrust(projectRoot);
  record[key] = hash;
  await saveTrust(projectRoot, record);
}

