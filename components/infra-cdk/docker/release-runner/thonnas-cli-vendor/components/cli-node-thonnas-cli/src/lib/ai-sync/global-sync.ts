/**
 * Safe global AI sync (FEAT-017 Phase 3): wraps the Phase 2 global rulesync runner in the safety layer.
 *
 * `runGlobalSync` takes the global lock, plans, asks consent for risky features, records an `incomplete`
 * manifest, backs up every file it could replace, runs rulesync, records what it wrote (sha256), removes
 * outputs of removed libs only when the file is unchanged, prunes old backups and marks the manifest `complete`.
 *
 * Findings that shaped it (phases/phase-3/changes/phase-3.rulesync-merge-notes.md): rulesync silently replaces
 * existing files, never deletes anything, and replaces user MCP/hooks/permissions entries, so those stay refused.
 *
 * @usecase GlobalLibSync@1.0.0
 */
import * as crypto from 'crypto';
import * as fs from 'fs-extra';
import * as path from 'path';
import { ThonnasError } from '../errors';
import { FileOperations } from '../file-operations';
import { LockManager } from '../lock-manager';
import { Logger } from '../logger';
import { isInteractiveTerminal } from '../project-link/gate-timings';
import { assertGlobalRootIsolatedInTests, getGlobalRoot } from '../thonnas-paths';
import { discoverLibs } from '../discovery';
import {
  DEFAULT_GLOBAL_TARGETS,
  GLOBAL_DEFAULT_FEATURES,
  GLOBAL_VERIFIED_FEATURES,
  GlobalPlanEntry,
  GlobalRulesyncOptions,
  readInstalledRulesyncVersion,
  RulesyncFeature,
  runGlobalRulesync,
} from './rulesync-runner';
import type { ExcludedLib } from './rulesync-aggregator';

export const GLOBAL_SYNC_MANIFEST_VERSION = 1;
/** Feature outputs that edit shared user files; they need consent and a verified tool. */
export const RISKY_GLOBAL_FEATURES: readonly RulesyncFeature[] = ['mcp', 'hooks', 'permissions'];
/** The only directories (relative to the global root) a global sync may write, back up or delete in. */
export const GLOBAL_OUTPUT_DIRS: readonly string[] = [
  '.claude/rules',
  '.claude/commands',
  '.claude/skills',
  '.claude/agents',
  '.cursor/commands',
  '.cursor/skills',
  '.cursor/agents',
];
const BACKUP_RUN_PATTERN = /^\d{8}T\d{9}-\d+$/;
const DEFAULT_BACKUP_RETENTION = 10;

// ---------------------------------------------------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------------------------------------------------

export interface GlobalSyncOutput {
  /** Home-relative, forward slashes. */
  path: string;
  kind: 'file' | 'jsonKey';
  sourceLib?: string;
  /** Absent for a planned-but-unconfirmed output (an `incomplete` manifest). */
  sha256?: string;
  /** Home-relative path of the backup made of the file this sync replaced. */
  backup?: string;
}

export interface GlobalSyncManifest {
  version: typeof GLOBAL_SYNC_MANIFEST_VERSION;
  lastRun: string;
  status: 'complete' | 'incomplete';
  rulesyncVersion: string;
  targets: string[];
  features: string[];
  libs: Array<{ key: string; version: string }>;
  outputs: GlobalSyncOutput[];
}

// @intent Refusals of the safety layer: exit 1 and nothing written
export class GlobalSyncRefusedError extends ThonnasError {
  constructor(message: string) {
    super(message, 1);
  }
}

export function getGlobalSyncManifestPath(globalRoot: string): string {
  return path.join(globalRoot, '.thonnas', 'global-sync-manifest.json');
}

export function getGlobalBackupsDir(globalRoot: string): string {
  return path.join(globalRoot, '.thonnas', 'backups');
}

// @intent Read the manifest; a missing file is fine, an unreadable or newer one is untrusted (nothing is ever deleted from it)
export async function readGlobalSyncManifest(
  globalRoot: string,
): Promise<{ manifest: GlobalSyncManifest | null; untrusted?: string }> {
  const manifestPath = getGlobalSyncManifestPath(globalRoot);
  if (!(await fs.pathExists(manifestPath))) return { manifest: null };
  try {
    const data = await fs.readJson(manifestPath);
    if (!data || typeof data !== 'object' || !Array.isArray(data.outputs)) {
      return { manifest: null, untrusted: `${manifestPath} is not a global sync manifest` };
    }
    if (data.version !== GLOBAL_SYNC_MANIFEST_VERSION) {
      return {
        manifest: null,
        untrusted: `${manifestPath} has version ${String(data.version)}, this CLI understands ${GLOBAL_SYNC_MANIFEST_VERSION}; update the CLI`,
      };
    }
    return { manifest: data as GlobalSyncManifest };
  } catch (error) {
    return { manifest: null, untrusted: `${manifestPath} is unreadable (${(error as Error).message})` };
  }
}

// @intent Write the manifest atomically: temp file in the same directory, then rename over the old one
export async function writeGlobalSyncManifest(globalRoot: string, manifest: GlobalSyncManifest): Promise<void> {
  const manifestPath = getGlobalSyncManifestPath(globalRoot);
  await fs.ensureDir(path.dirname(manifestPath));
  const temp = `${manifestPath}.tmp-${process.pid}`;
  const sorted: GlobalSyncManifest = {
    ...manifest,
    libs: [...manifest.libs].sort((a, b) => a.key.localeCompare(b.key)),
    outputs: [...manifest.outputs].sort((a, b) => a.path.localeCompare(b.path)),
  };
  await fs.writeJson(temp, sorted, { spaces: 2 });
  await fs.move(temp, manifestPath, { overwrite: true });
}

// ---------------------------------------------------------------------------------------------------------------------
// Path safety and hashing
// ---------------------------------------------------------------------------------------------------------------------

function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// @intent Real path of the deepest existing ancestor, with the not-yet-existing tail re-appended
async function realpathOfDeepestExisting(target: string): Promise<string> {
  const tail: string[] = [];
  let current = target;
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return path.join(real, ...tail.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return target;
      tail.push(path.basename(current));
      current = parent;
    }
  }
}

// @intent The one gate every backup, overwrite check and delete goes through (L-6, L-15)
export async function resolveGlobalOutputPath(globalRoot: string, relativePath: string): Promise<string> {
  const normalized = relativePath.replace(/\\/g, '/');
  const segments = normalized.split('/');
  if (
    !normalized ||
    path.posix.isAbsolute(normalized) ||
    /^[A-Za-z]:/.test(normalized) ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new GlobalSyncRefusedError(`Refusing global output path "${relativePath}": not a plain relative path.`);
  }
  const allowed = GLOBAL_OUTPUT_DIRS.find((dir) => normalized.startsWith(`${dir}/`));
  if (!allowed) {
    throw new GlobalSyncRefusedError(
      `Refusing global output path "${relativePath}": outside the verified output directories (${GLOBAL_OUTPUT_DIRS.join(', ')}).`,
    );
  }
  const absolute = path.join(globalRoot, ...segments);
  // Containment against the real path of the allowed directory itself, so a user's symlinked ~/.claude/commands works
  const allowedAbsolute = path.join(globalRoot, ...allowed.split('/'));
  const realAllowed = (await fs.pathExists(allowedAbsolute))
    ? await fs.realpath(allowedAbsolute)
    : path.join(await realpathOfDeepestExisting(globalRoot), ...allowed.split('/'));
  const realParent = await realpathOfDeepestExisting(path.dirname(absolute));
  if (!isInside(realParent, realAllowed)) {
    throw new GlobalSyncRefusedError(`Refusing global output path "${relativePath}": it resolves outside ${allowed}.`);
  }
  const stat = await fs.lstat(absolute).catch(() => null);
  if (stat?.isSymbolicLink()) {
    throw new GlobalSyncRefusedError(
      `Refusing global output path "${relativePath}": a symlink sits at the target path and is never overwritten or deleted.`,
    );
  }
  return absolute;
}

export async function sha256File(file: string): Promise<string> {
  return crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
}

function toRelative(globalRoot: string, absolute: string): string {
  return path.relative(globalRoot, absolute).split(path.sep).join('/');
}

// ---------------------------------------------------------------------------------------------------------------------
// Plan annotation, feature gating, consent
// ---------------------------------------------------------------------------------------------------------------------

export interface GlobalSyncPlanEntry extends GlobalPlanEntry {
  /** Home-relative path with forward slashes (the manifest key). */
  relative: string;
  /** Recorded in the manifest and unchanged since (path and sha256 match). */
  owned: boolean;
  /** Recorded in the manifest but the file changed since: the user edited it. */
  userEdited: boolean;
}

// @intent Add manifest-based ownership to the runner's plan entries (the runner never sees the manifest)
export async function annotatePlan(
  entries: GlobalPlanEntry[],
  manifest: GlobalSyncManifest | null,
  globalRoot: string,
): Promise<GlobalSyncPlanEntry[]> {
  const annotated: GlobalSyncPlanEntry[] = [];
  for (const entry of entries) {
    const relative = toRelative(globalRoot, entry.path);
    const recorded = manifest?.outputs.find((output) => output.path === relative && output.kind === 'file');
    let owned = false;
    let userEdited = false;
    if (entry.exists && recorded?.sha256) {
      owned = (await sha256File(entry.path)) === recorded.sha256;
      userEdited = !owned;
    }
    annotated.push({ ...entry, relative, owned, userEdited });
  }
  return annotated;
}

export interface GateResult {
  allowed: RulesyncFeature[];
  warnings: string[];
}

// @intent A feature is allowed only when verified for every requested tool; unknown tools are refused outright
export function gateFeatures(
  requested: RulesyncFeature[],
  targets: string[],
  verified: Readonly<Record<string, readonly RulesyncFeature[]>> = GLOBAL_VERIFIED_FEATURES,
): GateResult {
  for (const target of targets) {
    if (!verified[target]) {
      throw new GlobalSyncRefusedError(
        `Target "${target}" is not verified for the global sync (supported: ${Object.keys(verified).join(', ')}).`,
      );
    }
  }
  const allowed: RulesyncFeature[] = [];
  const warnings: string[] = [];
  for (const feature of requested) {
    const missing = targets.filter((target) => !verified[target].includes(feature));
    if (missing.length === 0) {
      allowed.push(feature);
    } else {
      warnings.push(
        `Feature "${feature}" is not verified for ${missing.join(', ')} in the global sync and was skipped` +
          (RISKY_GLOBAL_FEATURES.includes(feature) ? ' (it would replace entries you wrote yourself).' : '.'),
      );
    }
  }
  return { allowed, warnings };
}

export interface ConsentOptions {
  yes?: boolean;
  /** Defaults to a real terminal and not --json/--quiet/CI. */
  interactive?: boolean;
  json?: boolean;
  quiet?: boolean;
  confirm?: (message: string) => Promise<boolean>;
}

// @intent Ask once before MCP, hooks or permissions are added or changed globally (AC-4.6); removals and owned entries need none
export async function ensureGlobalFeatureConsent(
  entries: GlobalSyncPlanEntry[],
  options: ConsentOptions = {},
): Promise<{ granted: boolean; required: boolean; reason?: string }> {
  const risky = entries.filter((entry) => RISKY_GLOBAL_FEATURES.includes(entry.feature) && !entry.owned);
  if (risky.length === 0) return { granted: true, required: false };
  if (options.yes) return { granted: true, required: true };
  const interactive = options.interactive ?? isInteractiveTerminal({ json: options.json, quiet: options.quiet });
  if (!interactive) {
    return { granted: false, required: true, reason: 'Run non-interactively with --yes to allow them.' };
  }
  const features = [...new Set(risky.map((entry) => entry.feature))].join(', ');
  const message =
    `The global sync will add or change ${features} for every AI session on this machine ` +
    `(${risky.length} file${risky.length === 1 ? '' : 's'}). Continue?`;
  const confirm =
    options.confirm ??
    (async (text: string) => {
      const { default: inquirer } = await import('inquirer');
      const answer = await inquirer.prompt([{ type: 'confirm', name: 'ok', message: text, default: false }]);
      return Boolean(answer.ok);
    });
  return (await confirm(message)) ? { granted: true, required: true } : { granted: false, required: true, reason: 'Declined.' };
}

// ---------------------------------------------------------------------------------------------------------------------
// runGlobalSync
//
// Render-then-install: rulesync only ever writes into a scratch directory. Thonnas compares the rendered files with the
// real tool-global files, backs up what it would replace, and installs them itself, so every write to the real home goes
// through the containment gate, the manifest and the backup (rulesync's own dry-run lists only CHANGED files, and it
// replaces existing files silently, so it cannot be the source of truth for ownership or cleanup).
// ---------------------------------------------------------------------------------------------------------------------

export interface GlobalSyncOptions extends Omit<GlobalRulesyncOptions, 'rulesyncVersion' | 'outputRoot'> {
  /** The caller already holds the global lock (e.g. `lib remove -g`); neither acquired nor released here. */
  holdsLock?: boolean;
  lockWaitMs?: number;
  /** Consent for MCP, hooks and permissions in non-interactive runs. */
  yes?: boolean;
  interactive?: boolean;
  json?: boolean;
  confirm?: (message: string) => Promise<boolean>;
  /** Test seam: features verified per tool (defaults to GLOBAL_VERIFIED_FEATURES). */
  verifiedFeatures?: Readonly<Record<string, readonly RulesyncFeature[]>>;
  /** Backup run directories to keep (default 10). */
  backupRetention?: number;
  rulesyncVersion?: GlobalRulesyncOptions['rulesyncVersion'];
  /**
   * Only clean up: refresh files a previous sync already recorded and remove outputs of libs that are gone, but
   * never create files for libs that were not applied yet (used after `lib remove -g`).
   */
  cleanupOnly?: boolean;
  /** Test seam: runs after the incomplete manifest is written and the backups are made, before the first file is installed. */
  onBeforeInstall?: () => void | Promise<void>;
}

export type GlobalSyncAction = 'create' | 'update' | 'unchanged';

export interface GlobalSyncFile {
  path: string;
  relative: string;
  feature: RulesyncFeature;
  tool: string;
  action: GlobalSyncAction;
  sourceLib?: string;
  /** Absolute path of the backup made before this sync replaced the file. */
  backup?: string;
}

export interface GlobalSyncResult {
  scope: 'global';
  globalRoot: string;
  status: 'complete' | 'incomplete' | 'dry-run' | 'checked' | 'nothing-to-sync';
  targets: string[];
  features: RulesyncFeature[];
  requestedFeatures: RulesyncFeature[];
  files: GlobalSyncFile[];
  /** Files that would be backed up (dry-run) or were backed up. */
  backups: Array<{ path: string; backup?: string }>;
  backupDir?: string;
  /** Outputs of removed libs that were deleted (home-relative). */
  cleaned: string[];
  /** Outputs of removed libs left in place because the file changed since the sync (home-relative). */
  keptEdited: string[];
  /** Dry-run and check: outputs of removed libs a real run would delete (home-relative). */
  wouldClean: string[];
  skipped: Array<{ item: string; reason: string }>;
  warnings: string[];
  excludedLibs: ExcludedLib[];
  consentRequired: boolean;
  manifestPath: string;
  /** Check mode: whether the tool-global files differ from what a sync would write. */
  hasDiff?: boolean;
}

interface RenderedEntry {
  relative: string;
  feature: RulesyncFeature;
  tool: string;
  sourceLib?: string;
  scratchPath: string;
  sha256: string;
}

interface SyncPlanEntry extends GlobalSyncPlanEntry {
  scratchPath: string;
  /** sha256 of the rendered content. */
  desiredSha: string;
  /** sha256 of the file currently on disk, when it exists. */
  currentSha?: string;
}

function runId(now: Date, pid: number): string {
  const p = (n: number, width = 2) => String(n).padStart(width, '0');
  return (
    `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}T` +
    `${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}${p(now.getUTCMilliseconds(), 3)}-${pid}`
  );
}

// @intent Remove directories that became empty, but only below an allowed output directory (never the directory itself)
async function pruneEmptyParents(globalRoot: string, file: string): Promise<void> {
  const allowed = GLOBAL_OUTPUT_DIRS.map((dir) => path.join(globalRoot, ...dir.split('/'))).find((dir) => isInside(file, dir));
  if (!allowed) return;
  let current = path.dirname(file);
  while (current !== allowed && isInside(current, allowed)) {
    const entries = await fs.readdir(current).catch(() => ['not-empty']);
    if (entries.length > 0) return;
    await fs.rmdir(current).catch(() => undefined);
    current = path.dirname(current);
  }
}

// @intent Keep the newest N run directories under the backups dir; only direct children matching the run pattern are candidates
export async function pruneGlobalBackups(globalRoot: string, keep = DEFAULT_BACKUP_RETENTION, current?: string): Promise<string[]> {
  const dir = getGlobalBackupsDir(globalRoot);
  if (!(await fs.pathExists(dir))) return [];
  const runs = (await fs.readdir(dir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && BACKUP_RUN_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse();
  const removed: string[] = [];
  for (const name of runs.slice(Math.max(keep, 1))) {
    if (name === current) continue;
    const target = path.join(dir, name);
    if (path.dirname(target) !== dir) continue;
    await fs.remove(target);
    removed.push(name);
  }
  return removed;
}

// @intent Read-only listing of the backup runs (newest first) with the number of files in each, for `doctor`
export async function listGlobalBackups(globalRoot: string): Promise<Array<{ name: string; files: number }>> {
  const dir = getGlobalBackupsDir(globalRoot);
  if (!(await fs.pathExists(dir))) return [];
  const countFiles = async (folder: string): Promise<number> => {
    let total = 0;
    for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) {
      total += entry.isDirectory() ? await countFiles(path.join(folder, entry.name)) : 1;
    }
    return total;
  };
  const names = (await fs.readdir(dir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && BACKUP_RUN_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse();
  const runs: Array<{ name: string; files: number }> = [];
  for (const name of names) runs.push({ name, files: await countFiles(path.join(dir, name)) });
  return runs;
}

// @intent Outputs a previous sync recorded that the new plan no longer produces: delete only when unchanged
async function cleanupRemovedOutputs(
  globalRoot: string,
  previous: GlobalSyncOutput[],
  stillProduced: Set<string>,
  warnings: string[],
): Promise<{ cleaned: string[]; keptEdited: string[] }> {
  const cleaned: string[] = [];
  const keptEdited: string[] = [];
  for (const output of previous) {
    if (stillProduced.has(output.path)) continue;
    if (output.kind !== 'file') {
      warnings.push(`Manifest entry "${output.path}" is not a file output; left alone.`);
      continue;
    }
    let absolute: string;
    try {
      absolute = await resolveGlobalOutputPath(globalRoot, output.path);
    } catch (error) {
      warnings.push(`Not cleaning "${output.path}": ${(error as Error).message}`);
      continue;
    }
    if (!(await fs.pathExists(absolute))) continue;
    if (!output.sha256) {
      keptEdited.push(output.path);
      warnings.push(`Left "${output.path}" in place: the earlier sync never confirmed writing it.`);
      continue;
    }
    if ((await sha256File(absolute)) !== output.sha256) {
      keptEdited.push(output.path);
      warnings.push(`Left "${output.path}" in place: it changed since the sync wrote it (your edits are kept).`);
      continue;
    }
    await fs.remove(absolute);
    await pruneEmptyParents(globalRoot, absolute);
    cleaned.push(output.path);
  }
  return { cleaned, keptEdited };
}

// @intent Render the global pass into a scratch directory with rulesync and hash every rendered file
async function renderToScratch(
  scratch: string,
  runnerOptions: GlobalRulesyncOptions,
  features: RulesyncFeature[],
): Promise<{ entries: RenderedEntry[]; result: Awaited<ReturnType<typeof runGlobalRulesync>> }> {
  await fs.remove(scratch);
  await fs.ensureDir(scratch);
  const result = await runGlobalRulesync({ ...runnerOptions, features, outputRoot: scratch, dryRun: false, check: false });
  const entries: RenderedEntry[] = [];
  for (const planned of result.plan) {
    if (!(await fs.pathExists(planned.path))) continue;
    entries.push({
      relative: toRelative(scratch, planned.path),
      feature: planned.feature,
      tool: planned.tool,
      ...(planned.sourceLib ? { sourceLib: planned.sourceLib } : {}),
      scratchPath: planned.path,
      sha256: await sha256File(planned.path),
    });
  }
  return { entries, result };
}

// @intent Compare the rendered files with the real tool-global files and the manifest
async function buildSyncPlan(
  globalRoot: string,
  rendered: RenderedEntry[],
  manifest: GlobalSyncManifest | null,
): Promise<SyncPlanEntry[]> {
  const base: GlobalPlanEntry[] = [];
  for (const entry of rendered) {
    const absolute = path.join(globalRoot, ...entry.relative.split('/'));
    base.push({
      path: absolute,
      feature: entry.feature,
      tool: entry.tool,
      exists: await fs.pathExists(absolute),
      ...(entry.sourceLib ? { sourceLib: entry.sourceLib } : {}),
    });
  }
  const annotated = await annotatePlan(base, manifest, globalRoot);
  const plan: SyncPlanEntry[] = [];
  for (let i = 0; i < annotated.length; i++) {
    const entry = annotated[i];
    const isFile = entry.exists && (await fs.stat(entry.path).then((s) => s.isFile(), () => false));
    plan.push({
      ...entry,
      scratchPath: rendered[i].scratchPath,
      desiredSha: rendered[i].sha256,
      ...(isFile ? { currentSha: await sha256File(entry.path) } : {}),
    });
  }
  return plan;
}

const actionOf = (entry: SyncPlanEntry): GlobalSyncAction =>
  !entry.exists ? 'create' : entry.currentSha === entry.desiredSha ? 'unchanged' : 'update';

// @intent Install a rendered file atomically: copy next to the target, then rename over it
async function installFromScratch(scratchPath: string, target: string): Promise<void> {
  await fs.ensureDir(path.dirname(target));
  const temp = `${target}.thonnas-tmp-${process.pid}`;
  await fs.copyFile(scratchPath, temp);
  try {
    await fs.move(temp, target, { overwrite: true });
  } catch (error) {
    await fs.remove(temp).catch(() => undefined);
    throw error;
  }
}

// @usecase GlobalLibSync@1.0.0
// @intent Apply machine-wide libs to the tool-global locations with lock, consent, backups, manifest and cleanup (AC-4.2..4.7)
export async function runGlobalSync(options: GlobalSyncOptions = {}): Promise<GlobalSyncResult> {
  assertGlobalRootIsolatedInTests();
  // @intent Root comes from getGlobalRoot() only, never a project root (L-8)
  const globalRoot = path.resolve(getGlobalRoot());
  const targets = options.targets && options.targets.length > 0 ? options.targets : [...DEFAULT_GLOBAL_TARGETS];
  const requestedFeatures = options.features && options.features.length > 0 ? options.features : [...GLOBAL_DEFAULT_FEATURES];
  const dryRun = Boolean(options.dryRun);
  const check = Boolean(options.check);
  const manifestPath = getGlobalSyncManifestPath(globalRoot);
  const warnings: string[] = [];

  const gate = gateFeatures(requestedFeatures, targets, options.verifiedFeatures);
  warnings.push(...gate.warnings);
  let features = gate.allowed;

  // @intent Take the lock BEFORE reading the manifest and planning, so a concurrent sync cannot leave this plan stale
  const holdsLock = Boolean(options.holdsLock);
  const needsLock = !dryRun && !check && !holdsLock;
  if (needsLock) {
    await LockManager.acquireLock('ai sync (global)', `global-sync-${Date.now()}`, {
      root: globalRoot,
      waitMs: options.lockWaitMs ?? 30_000,
    });
  }
  try {
  const { manifest: previous, untrusted } = await readGlobalSyncManifest(globalRoot);
  if (untrusted) {
    warnings.push(`Ignoring the global sync manifest: ${untrusted}. Existing files are treated as yours and backed up; nothing is cleaned up.`);
  }
  const trusted = untrusted ? null : previous;

  const runnerOptions: GlobalRulesyncOptions = {
    targets,
    excludeLibKeys: options.excludeLibKeys,
    quiet: options.quiet,
    rulesyncGenerate: options.rulesyncGenerate,
    rulesyncVersion: options.rulesyncVersion,
  };
  const id = runId(new Date(), process.pid);
  const scratch = path.join(globalRoot, '.thonnas', 'tmp', `render-${id}`);

  try {
    // 1. Render into scratch: rulesync never writes the real home
    let rendered = await renderToScratch(scratch, runnerOptions, features);
    let plan = await buildSyncPlan(globalRoot, rendered.entries, trusted);

    // 2. Safety: every planned path must pass the containment gate before anything is written
    const assertPlanSafe = async (entries: SyncPlanEntry[]): Promise<void> => {
      for (const entry of entries) {
        await resolveGlobalOutputPath(globalRoot, entry.relative);
        if (entry.exists && entry.currentSha === undefined) {
          throw new GlobalSyncRefusedError(`Refusing global output path "${entry.relative}": something that is not a regular file sits at the target path.`);
        }
      }
    };
    await assertPlanSafe(plan);

    // 3. Consent for risky features; without it they are skipped and the rest still syncs
    const consent = await ensureGlobalFeatureConsent(plan, {
      yes: options.yes,
      interactive: options.interactive,
      json: options.json,
      quiet: options.quiet,
      confirm: options.confirm,
    });
    if (!consent.granted) {
      const dropped = features.filter((feature) => RISKY_GLOBAL_FEATURES.includes(feature));
      warnings.push(`Skipped ${dropped.join(', ')}: consent was not given. ${consent.reason ?? ''}`.trim());
      features = features.filter((feature) => !RISKY_GLOBAL_FEATURES.includes(feature));
      rendered = await renderToScratch(scratch, runnerOptions, features);
      plan = await buildSyncPlan(globalRoot, rendered.entries, trusted);
      await assertPlanSafe(plan);
    }

    // F-002: after `lib remove -g` only clean up; never create files for libs that were not applied yet
    if (options.cleanupOnly) {
      const recorded = new Set((trusted?.outputs ?? []).map((output) => output.path));
      const fresh = plan.filter((entry) => !recorded.has(entry.relative));
      plan = plan.filter((entry) => recorded.has(entry.relative));
      if (fresh.length > 0) {
        warnings.push(`${fresh.length} new output(s) from other libs were not applied; run \`thonnas ai sync\` to apply them.`);
      }
    }
    for (const warning of rendered.result.warnings) {
      if (!warnings.includes(warning)) warnings.push(warning);
    }

    const result: GlobalSyncResult = {
      scope: 'global',
      globalRoot,
      status: 'nothing-to-sync',
      targets,
      features,
      requestedFeatures,
      files: [],
      backups: [],
      cleaned: [],
      keptEdited: [],
      wouldClean: [],
      skipped: [],
      warnings,
      excludedLibs: rendered.result.excludedLibs,
      consentRequired: consent.required,
      manifestPath,
    };

    const previousOutputs = trusted ? trusted.outputs : [];
    const plannedRelatives = new Set(plan.map((entry) => entry.relative));
    // A lib the project also has is skipped by this run (project copy wins), but its earlier global outputs are left
    // exactly as they are: skipping must never delete files that sessions outside this project still rely on
    // Only libs that are still installed machine-wide count: a lib that is gone has nothing to protect
    const excluded = new Set((rendered.result.excludedLibs ?? []).map((lib) => lib.key));
    // When every machine-wide lib is excluded nothing is rendered, so the generated registry rule is retained with them
    const everythingExcluded = excluded.size > 0 && plan.length === 0;
    const retained = previousOutputs.filter(
      (output) =>
        !plannedRelatives.has(output.path) &&
        ((output.sourceLib && excluded.has(output.sourceLib)) || (everythingExcluded && !output.sourceLib)),
    );
    const keptRelatives = new Set([...plannedRelatives, ...retained.map((output) => output.path)]);
    // Nothing is lost by replacing a file whose bytes already match what would be written
    const needsBackup = plan.filter((entry) => entry.exists && !entry.owned && entry.currentSha !== entry.desiredSha);
    const leftovers = previousOutputs.filter((output) => !keptRelatives.has(output.path));
    const filesOf = (backups: Map<string, string> = new Map()): GlobalSyncFile[] =>
      plan.map((entry) => ({
        path: entry.path,
        relative: entry.relative,
        feature: entry.feature,
        tool: entry.tool,
        action: actionOf(entry),
        ...(entry.sourceLib ? { sourceLib: entry.sourceLib } : {}),
        ...(backups.has(entry.relative) ? { backup: backups.get(entry.relative) } : {}),
      }));

    if (plan.length === 0 && previousOutputs.length === 0) {
      return result;
    }

    // 4. Dry-run and check never write the real home
    if (dryRun || check) {
      result.files = filesOf();
      result.backups = needsBackup.map((entry) => ({ path: entry.relative }));
      for (const output of leftovers) {
        const absolute = output.kind === 'file' ? await resolveGlobalOutputPath(globalRoot, output.path).catch(() => null) : null;
        if (absolute && output.sha256 && (await fs.pathExists(absolute)) && (await sha256File(absolute)) === output.sha256) {
          result.wouldClean.push(output.path);
        }
      }
      if (check) {
        result.hasDiff = plan.some((entry) => actionOf(entry) !== 'unchanged') || result.wouldClean.length > 0;
        result.status = 'checked';
      } else {
        result.status = 'dry-run';
      }
      return result;
    }

    // 5. Real run (the global lock has been held since before the manifest was read)
    {
      const appliedKeys = new Set((trusted?.libs ?? []).map((lib) => lib.key));
      const libs = (await discoverLibs(globalRoot))
        .filter((lib) => !(options.excludeLibKeys ?? []).includes(lib.key))
        .filter((lib) => !options.cleanupOnly || appliedKeys.has(lib.key))
        .map((lib) => ({ key: lib.key, version: lib.version }));
      const rulesyncVersion = readInstalledRulesyncVersion() ?? 'embedded';
      const baseManifest = { version: GLOBAL_SYNC_MANIFEST_VERSION, rulesyncVersion, targets, features, libs } as const;

      // 5a. incomplete manifest first: previous outputs plus every planned path (planned ones without a hash),
      //     so a crash never leaves written files unrecorded
      const pendingOutputs: GlobalSyncOutput[] = [
        ...previousOutputs,
        ...plan
          .filter((entry) => !previousOutputs.some((output) => output.path === entry.relative))
          .map((entry): GlobalSyncOutput => ({ path: entry.relative, kind: 'file', ...(entry.sourceLib ? { sourceLib: entry.sourceLib } : {}) })),
      ];
      await writeGlobalSyncManifest(globalRoot, { ...baseManifest, lastRun: new Date().toISOString(), status: 'incomplete', outputs: pendingOutputs });
      result.status = 'incomplete';

      // 5b. back up everything the install would replace
      const backupDir = path.join(getGlobalBackupsDir(globalRoot), id);
      const fileOps = new FileOperations(backupDir);
      const backedUp = new Map<string, string>();
      for (const entry of needsBackup) {
        const backup = await fileOps.backupMirrored(entry.path, globalRoot);
        backedUp.set(entry.relative, backup);
        result.backups.push({ path: entry.relative, backup });
      }
      if (backedUp.size > 0) result.backupDir = backupDir;
      await options.onBeforeInstall?.();

      // 5c. install only what changed (unchanged files are never touched)
      result.files = filesOf(backedUp);
      for (const entry of plan) {
        if (actionOf(entry) === 'unchanged') continue;
        await installFromScratch(entry.scratchPath, entry.path);
      }

      // 5d. record what is on disk now, with hashes
      const outputs: GlobalSyncOutput[] = [];
      for (const entry of plan) {
        const sha256 = (await fs.pathExists(entry.path)) ? await sha256File(entry.path) : undefined;
        const priorBackup = previousOutputs.find((output) => output.path === entry.relative)?.backup;
        const backupAbs = backedUp.get(entry.relative);
        const backupRel = backupAbs
          ? toRelative(globalRoot, backupAbs)
          : priorBackup && (await fs.pathExists(path.join(globalRoot, ...priorBackup.split('/'))))
            ? priorBackup
            : undefined;
        outputs.push({
          path: entry.relative,
          kind: 'file',
          ...(entry.sourceLib ? { sourceLib: entry.sourceLib } : {}),
          ...(sha256 ? { sha256 } : {}),
          ...(backupRel ? { backup: backupRel } : {}),
        });
      }

      // 5e. clean up outputs of removed libs (hash-gated), then mark the manifest complete
      const { cleaned, keptEdited } = await cleanupRemovedOutputs(globalRoot, previousOutputs, keptRelatives, warnings);
      result.cleaned = cleaned;
      result.keptEdited = keptEdited;
      await writeGlobalSyncManifest(globalRoot, { ...baseManifest, lastRun: new Date().toISOString(), status: 'complete', outputs: [...outputs, ...retained] });
      result.status = 'complete';

      // 5f. retention
      await pruneGlobalBackups(globalRoot, options.backupRetention ?? DEFAULT_BACKUP_RETENTION, id);

      if (!options.quiet) {
        Logger.info(
          `Global sync complete: ${result.files.filter((f) => f.action !== 'unchanged').length} file(s) written, ` +
            `${result.backups.length} backed up, ${cleaned.length} cleaned.`,
        );
      }
      return result;
    }
  } finally {
    await fs.remove(scratch).catch(() => undefined);
  }
  } finally {
    if (needsLock) await LockManager.releaseLock();
  }
}

