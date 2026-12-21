/**
 * The local deployment ledger (FEAT-010 phase 2, AC-3.1): every production deployment this machine reported, with its manifest snapshot,
 * so a rollback never needs the marketplace to find the earlier deployment. Kept in `<root>/.thonnas/deployments/ledger.json`
 * (gitignored). A second machine or CI runner without the file has no ledger and a rollback there only warns (OQ-3 interim answer).
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import * as path from 'path';
import { DeploymentPackage } from './deployment-client';
import { deploymentsDir, readStateFile, writeStateFile } from './deployment-files';

export type LedgerSource = 'release' | 'rollback' | 'report';

export interface LedgerEntry {
  deploymentId: string;
  env: string;
  deployedAt: string;
  packages: DeploymentPackage[];
  source: LedgerSource;
  releaseId?: string;
  imageTag?: string;
  gitTag?: string;
  restoresDeploymentId?: string;
  /** True once the marketplace has the deployment. */
  posted: boolean;
}

interface LedgerFile {
  version: 1;
  entries: LedgerEntry[];
}

/** The newest entries kept per environment. */
export const LEDGER_KEEP_PER_ENV = 50;

const isLedgerFile = (v: unknown): v is LedgerFile => !!v && typeof v === 'object' && (v as LedgerFile).version === 1 && Array.isArray((v as LedgerFile).entries);

export class DeploymentLedger {
  private readonly file: string;

  constructor(root: string) {
    this.file = path.join(deploymentsDir(root), 'ledger.json');
  }

  private load(): LedgerEntry[] {
    const data = readStateFile(this.file, isLedgerFile);
    return (data?.entries ?? []).filter((e) => e && typeof e.deploymentId === 'string' && typeof e.env === 'string' && Array.isArray(e.packages));
  }

  private save(entries: LedgerEntry[]): void {
    writeStateFile(this.file, { version: 1, entries } satisfies LedgerFile);
  }

  // @intent Add an entry; the newest LEDGER_KEEP_PER_ENV of its environment are kept
  append(entry: LedgerEntry): void {
    const all = this.load().filter((e) => e.deploymentId !== entry.deploymentId);
    all.push(entry);
    const sameEnv = all.filter((e) => e.env === entry.env);
    const drop = new Set(sameEnv.slice(0, Math.max(0, sameEnv.length - LEDGER_KEEP_PER_ENV)).map((e) => e.deploymentId));
    this.save(all.filter((e) => !drop.has(e.deploymentId)));
  }

  /** Entries of one environment, oldest first. */
  list(env: string): LedgerEntry[] {
    return this.load().filter((e) => e.env === env);
  }

  latest(env: string): LedgerEntry | undefined {
    const entries = this.list(env);
    return entries[entries.length - 1];
  }

  // @intent The deployment a rollback `--release-id` names: the release id, the image tag or the git tag it was made with
  findForRelease(env: string, releaseId: string): LedgerEntry | undefined {
    const matches = this.list(env).filter((e) => e.releaseId === releaseId || e.imageTag === releaseId || e.gitTag === releaseId);
    return matches[matches.length - 1];
  }

  /** The entry before `deploymentId` in the same environment. */
  previousOf(env: string, deploymentId: string): LedgerEntry | undefined {
    const entries = this.list(env);
    const index = entries.findIndex((e) => e.deploymentId === deploymentId);
    return index > 0 ? entries[index - 1] : undefined;
  }

  markPosted(deploymentId: string): void {
    const all = this.load();
    const entry = all.find((e) => e.deploymentId === deploymentId);
    if (!entry || entry.posted) return;
    entry.posted = true;
    this.save(all);
  }
}

