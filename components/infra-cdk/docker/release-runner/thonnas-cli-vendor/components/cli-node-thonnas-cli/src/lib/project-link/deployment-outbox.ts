/**
 * The deployment outbox (FEAT-010 phase 2, AC-4.3): a post that could not be delivered (marketplace down, slow, failing, or the user not
 * logged in) is kept in `<root>/.thonnas/deployments/outbox.json` and replayed on the next release, install, infra apply or
 * `deployment report`. The server orders deployments by `deployedAt`, so an older replay never supersedes a newer deployment. The file holds
 * the posted body only (it carries the secret's hash, never the secret).
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import * as path from 'path';
import { Deadline } from './deadline';
import { DeploymentBody, DeploymentOutcome, postDeployment } from './deployment-client';
import { deploymentsDir, readStateFile, writeStateFile } from './deployment-files';

export interface OutboxEntry {
  deploymentId: string;
  projectId: string;
  registryUrl: string;
  body: DeploymentBody;
  queuedAt: string;
  attempts: number;
}

interface OutboxFile {
  version: 1;
  entries: OutboxEntry[];
}

export const OUTBOX_MAX_ENTRIES = 20;
export const OUTBOX_MAX_AGE_MS = 30 * 24 * 3600 * 1000;

export interface ReplayResult {
  sent: number;
  /** Entries given up on: the marketplace refused them for good. */
  dropped: number;
  /** Entries still waiting. */
  remaining: number;
  stoppedBecause?: 'not_authenticated' | 'time_budget' | 'unavailable';
}

const isOutboxFile = (v: unknown): v is OutboxFile => !!v && typeof v === 'object' && (v as OutboxFile).version === 1 && Array.isArray((v as OutboxFile).entries);

export class DeploymentOutbox {
  private readonly file: string;

  constructor(
    root: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.file = path.join(deploymentsDir(root), 'outbox.json');
  }

  private load(): OutboxEntry[] {
    const cutoff = this.now().getTime() - OUTBOX_MAX_AGE_MS;
    return (readStateFile(this.file, isOutboxFile)?.entries ?? []).filter(
      (e) => e && typeof e.deploymentId === 'string' && e.body && Date.parse(e.queuedAt) >= cutoff,
    );
  }

  private save(entries: OutboxEntry[]): void {
    writeStateFile(this.file, { version: 1, entries } satisfies OutboxFile);
  }

  size(): number {
    return this.load().length;
  }

  // @intent Keep a failed post for later; the same deploymentId is never queued twice, and only the newest OUTBOX_MAX_ENTRIES stay
  enqueue(entry: Omit<OutboxEntry, 'queuedAt' | 'attempts'>): void {
    const entries = this.load().filter((e) => e.deploymentId !== entry.deploymentId);
    entries.push({ ...entry, queuedAt: this.now().toISOString(), attempts: 1 });
    this.save(entries.slice(-OUTBOX_MAX_ENTRIES));
  }

  // @intent Send the waiting posts oldest first within the shared deadline; never throws
  async replay(opts: { token: string; deadline: Deadline; fetchImpl?: typeof fetch; sleepImpl?: (ms: number) => Promise<void> }): Promise<ReplayResult> {
    const entries = this.load();
    const done = new Set<string>();
    const tried = new Set<string>();
    const result: ReplayResult = { sent: 0, dropped: 0, remaining: 0 };
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      if (result.stoppedBecause) continue;
      if (opts.deadline.expired()) {
        result.stoppedBecause = 'time_budget';
        continue;
      }
      const outcome: DeploymentOutcome = await postDeployment({
        registryUrl: entry.registryUrl,
        projectId: entry.projectId,
        token: opts.token,
        body: entry.body,
        deadline: opts.deadline,
        fetchImpl: opts.fetchImpl,
        sleepImpl: opts.sleepImpl,
      });
      switch (outcome.kind) {
        case 'recorded':
        case 'ignored':
          result.sent += 1;
          done.add(entry.deploymentId);
          break;
        case 'conflict':
        case 'project_not_found':
          result.dropped += 1;
          done.add(entry.deploymentId);
          break;
        case 'rejected':
          // only a request the server will never accept is dropped; a 403 (another account) or 408 may succeed later
          if ([400, 409, 413, 422].includes(outcome.status)) {
            result.dropped += 1;
            done.add(entry.deploymentId);
          } else {
            result.stoppedBecause = 'unavailable';
            tried.add(entry.deploymentId);
          }
          break;
        case 'not_authenticated':
          result.stoppedBecause = 'not_authenticated';
          break;
        case 'unavailable':
          result.stoppedBecause = 'unavailable';
          tried.add(entry.deploymentId);
          break;
      }
    }
    // the file is read again before it is written: another command may have queued a post while this one waited for the network
    const fresh = this.load()
      .filter((e) => !done.has(e.deploymentId))
      .map((e) => (tried.has(e.deploymentId) ? { ...e, attempts: e.attempts + 1 } : e));
    result.remaining = fresh.length;
    if (entries.length > 0) this.save(fresh);
    return result;
  }
}

