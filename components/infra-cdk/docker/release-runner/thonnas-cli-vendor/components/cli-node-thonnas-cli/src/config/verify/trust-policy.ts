import { hashScript, isTrusted, loadTrust, saveTrust } from './trust';

// @intent Decide which verify scripts may run: trusted ones, ones the user confirms now, or ones --yes covers

export interface TrustCandidate {
  key: string;
  /** Human label for the package that owns the script (component or module). */
  packageLabel: string;
  /** Script path relative to the package. */
  script: string;
  /** Absolute script path used for hashing. */
  absPath: string;
}

export interface TrustPolicyOptions {
  projectRoot: string;
  yes?: boolean;
  /** No prompting allowed (flag, CI or no TTY). */
  nonInteractive?: boolean;
  prompt?: (message: string) => Promise<string>;
  log?: (line: string) => void;
}

// @intent Returns key -> trusted sha256 for every script allowed to run (callers re-check the hash right before running)
export async function confirmTrust(
  candidates: readonly TrustCandidate[],
  options: TrustPolicyOptions,
): Promise<Map<string, string>> {
  const allowed = new Map<string, string>();
  const record = await loadTrust(options.projectRoot);
  const pending: Array<TrustCandidate & { hash: string }> = [];

  for (const candidate of candidates) {
    const hash = await hashScript(candidate.absPath);
    if (!hash) continue; // missing script: the runner reports it
    if (isTrusted(record, candidate.key, hash)) allowed.set(candidate.key, hash);
    else pending.push({ ...candidate, hash });
  }
  if (pending.length === 0) return allowed;

  let approved = options.yes === true;
  if (!approved && !options.nonInteractive && options.prompt) {
    const log = options.log ?? ((line: string) => console.log(line));
    log('These verify scripts have not been trusted in this project and will run with your configured values:');
    for (const p of pending) log(`  - ${p.packageLabel}: ${p.script}`);
    const answer = (await options.prompt('Trust and run them? [y/N] ')).trim().toLowerCase();
    approved = answer === 'y' || answer === 'yes';
  }
  if (!approved) return allowed;

  for (const p of pending) {
    record[p.key] = p.hash;
    allowed.set(p.key, p.hash);
  }
  await saveTrust(options.projectRoot, record);
  return allowed;
}

