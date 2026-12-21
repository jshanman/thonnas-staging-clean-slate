import path from 'node:path';
import { normalizeVerify, DEFAULT_VERIFY_TIMEOUT_SECONDS } from '../../lib/guide-verify';

// @intent Entries that point at the same script share one run per env (e.g. the AWS key pair)

export interface VerifyTargetEntry {
  /** Stable identity of the entry (scope + kind + name). */
  id: string;
  packageDir: string;
  /** Component instance (alias) the entry belongs to; instances of one component never share a run. */
  instanceKey?: string;
  verify: unknown;
}

export interface VerifyGroup {
  key: string;
  packageDir: string;
  instanceKey?: string;
  script: string;
  timeoutSeconds: number;
  memberIds: string[];
}

// @intent Group verify-bearing entries by (package dir, script); the longest declared timeout wins
export function groupVerifyTargets(entries: readonly VerifyTargetEntry[]): VerifyGroup[] {
  const groups = new Map<string, VerifyGroup>();
  for (const entry of entries) {
    const normalized = normalizeVerify(entry.verify);
    if (!normalized) continue;
    const key = `${entry.instanceKey ?? ''}|${path.resolve(entry.packageDir, normalized.script)}`;
    const existing = groups.get(key);
    if (existing) {
      existing.memberIds.push(entry.id);
      existing.timeoutSeconds = Math.max(existing.timeoutSeconds, normalized.timeoutSeconds ?? DEFAULT_VERIFY_TIMEOUT_SECONDS);
      continue;
    }
    groups.set(key, {
      key,
      packageDir: entry.packageDir,
      instanceKey: entry.instanceKey,
      script: normalized.script,
      timeoutSeconds: normalized.timeoutSeconds,
      memberIds: [entry.id],
    });
  }
  return [...groups.values()];
}

