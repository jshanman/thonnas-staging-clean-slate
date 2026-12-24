import path from 'node:path';
import { loadAggregatedMetadata } from '../resolution/aggregate';
import { SecretProviderRegistry } from '../resolution/secret-provider-registry';
import { getEffectiveDefault } from '../utils/default-by-env';
import { loadProjectConfig, getProjectConfigValue } from '../utils/project-config';
import { needsSetupInput, sourceTypeKind } from '../utils/source-type';
import { getConfigValueFromEnv, isSecretEntryRequired } from '../cli/handlers';
import { normalizeVerify } from '../../lib/guide-verify';
import { groupVerifyTargets, type VerifyGroup } from '../verify/group';
import { runVerifyScript, type VerifyRequest, type VerifyRunResult } from '../verify/runner';
import { confirmTrust, type TrustCandidate } from '../verify/trust-policy';
import { trustKey } from '../verify/trust';
import {
  DoctorError,
  emptySummary,
  type DoctorOptions,
  type DoctorReport,
  type DoctorResult,
  type DoctorEntryKind,
} from './types';

// @intent Check every user-provided value for one env: resolve it without prompting, then run its verify script

export interface DoctorEntry {
  id: string;
  name: string;
  kind: DoctorEntryKind;
  scope: string;
  componentKey: string;
  componentAlias?: string;
  componentInstanceKey: string;
  componentDir?: string;
  packageDir: string;
  required: boolean;
  guide?: string;
  verify?: unknown;
  moduleAlias?: string;
  defaultValue?: string;
}

export interface DoctorDeps {
  resolveSecret(entry: DoctorEntry): Promise<string | undefined>;
  resolveConfig(entry: DoctorEntry): Promise<string | undefined>;
  runVerify(request: VerifyRequest): Promise<VerifyRunResult>;
}

const toPosix = (p: string) => p.split(path.sep).join('/');

export class ConfigDoctor {
  constructor(
    private readonly options: DoctorOptions,
    private readonly depsOverride?: Partial<DoctorDeps>,
  ) {}

  // @intent Non-interactive when asked, in CI, or without a TTY; doctor itself never prompts for values
  private isNonInteractive(): boolean {
    if (this.options.nonInteractive) return true;
    if (process.env.CI) return true;
    return !process.stdin.isTTY;
  }

  // @intent Enumerate user-provided entries (secrets and config, exports and internals) after applying component/module filters
  async collect(): Promise<{ entries: DoctorEntry[]; deps: DoctorDeps }> {
    const { projectRoot, env } = this.options;
    let registryOfSecrets: SecretProviderRegistry | undefined;
    try {
      registryOfSecrets = this.depsOverride?.resolveSecret ? undefined : await SecretProviderRegistry.create(projectRoot);
    } catch (err) {
      throw new DoctorError(`No usable secret provider: ${(err as Error).message}`, 3);
    }
    const { aggregated, registry } = await loadAggregatedMetadata(projectRoot);
    const projectConfig = await loadProjectConfig(projectRoot);
    const entries: DoctorEntry[] = [];

    for (const [instanceKey, aggregate] of aggregated.components.entries()) {
      const componentKey = aggregate.componentKey;
      const meta = registry.getByKey(componentKey)[0];
      if (meta?.envScopes?.length && !meta.envScopes.includes(env)) continue;
      const base = {
        componentKey,
        componentAlias: aggregate.componentAlias,
        componentInstanceKey: instanceKey,
        componentDir: meta?.directory,
      };
      const label = aggregate.componentAlias ?? componentKey;
      const add = (kind: DoctorEntryKind, e: Record<string, any>, required: boolean) => {
        const moduleAlias = e.moduleAlias as string | undefined;
        entries.push({
          ...base,
          id: `${instanceKey}|${moduleAlias ?? ''}|${kind}|${e.name}`,
          name: e.name,
          kind,
          scope: moduleAlias ? `${label}/${moduleAlias}` : label,
          packageDir: e.packageDir ?? meta?.directory ?? projectRoot,
          required,
          guide: typeof e.guide === 'string' ? e.guide : undefined,
          verify: e.verify,
          moduleAlias,
          defaultValue: kind === 'config' ? stringDefault(getEffectiveDefault(e as never, env)) : undefined,
        });
      };
      for (const e of aggregated.secretExports.get(instanceKey)?.values() ?? []) {
        if (needsSetupInput(e.sourceType)) add('secret', e, isSecretEntryRequired(e.required));
      }
      for (const e of aggregate.secretInternal) {
        if (needsSetupInput(e.sourceType)) add('secret', e, isSecretEntryRequired(e.required));
      }
      for (const e of aggregated.configExports.get(instanceKey)?.values() ?? []) {
        if (sourceTypeKind(e.sourceType) === 'user-provided') add('config', e, e.required !== false);
      }
      for (const e of aggregate.configInternal) {
        if (sourceTypeKind(e.sourceType) === 'user-provided') add('config', e, e.required !== false);
      }
    }

    const deps: DoctorDeps = {
      resolveSecret:
        this.depsOverride?.resolveSecret ??
        (async (entry) => {
          const value = await registryOfSecrets!.resolve({
            componentKey: entry.componentKey,
            componentAlias: entry.componentAlias,
            componentInstanceKey: entry.componentInstanceKey,
            secretName: entry.name,
            env,
            componentDir: entry.componentDir,
          });
          return value?.trim() || undefined;
        }),
      resolveConfig:
        this.depsOverride?.resolveConfig ??
        (async (entry) => {
          const fromProject =
            getProjectConfigValue(projectConfig, env, entry.name) ?? getProjectConfigValue(projectConfig, 'default', entry.name);
          const fromEnvFile = entry.componentDir
            ? await getConfigValueFromEnv(entry.componentDir, env, entry.name, projectConfig)
            : undefined;
          return (fromEnvFile ?? fromProject ?? entry.defaultValue)?.trim() || undefined;
        }),
      runVerify: this.depsOverride?.runVerify ?? runVerifyScript,
    };
    return { entries, deps };
  }

  // @intent Resolve, classify and verify; never prompts for values, never emits a value
  async run(): Promise<DoctorReport> {
    const { projectRoot, env } = this.options;
    const { entries: all, deps } = await this.collect();
    const selected = all.filter(
      (e) =>
        (!this.options.component || e.componentKey === this.options.component || e.componentAlias === this.options.component) &&
        (!this.options.module || e.moduleAlias === this.options.module),
    );

    const values = new Map<string, string | undefined>();
    const valueOf = async (entry: DoctorEntry): Promise<string | undefined> => {
      if (!values.has(entry.id)) {
        values.set(entry.id, entry.kind === 'secret' ? await deps.resolveSecret(entry) : await deps.resolveConfig(entry));
      }
      return values.get(entry.id);
    };
    for (const e of selected) await valueOf(e);

    const resultsById = new Map<string, DoctorResult>();
    const rel = (entry: DoctorEntry, p: string) => toPosix(path.relative(projectRoot, path.resolve(entry.packageDir, p)));
    const base = (e: DoctorEntry): DoctorResult => ({
      name: e.name,
      scope: e.scope,
      kind: e.kind,
      required: e.required,
      status: 'skipped',
      guide: e.guide ? rel(e, e.guide) : undefined,
      verifyScript: normalizeVerify(e.verify) ? rel(e, normalizeVerify(e.verify)!.script) : undefined,
    });

    const verifiable: DoctorEntry[] = [];
    for (const e of selected) {
      const result = base(e);
      resultsById.set(e.id, result);
      if (!(await valueOf(e))) {
        // @intent An optional config entry with no value is skipped (Phase 8); secrets keep 'missing' so their guide is still listed
        const optionalConfig = e.kind === 'config' && !e.required;
        result.status = optionalConfig ? 'skipped' : 'missing';
        result.message = optionalConfig ? 'optional, no value set for this environment' : 'no value found for this environment';
        // still part of its script group so siblings know the group cannot run
        if (normalizeVerify(e.verify)) verifiable.push(e);
      } else if (!normalizeVerify(e.verify)) {
        result.status = 'skipped';
        result.message = 'no verify script declared';
      } else {
        verifiable.push(e);
      }
    }

    const groups = groupVerifyTargets(
      verifiable.map((e) => ({ id: e.id, packageDir: e.packageDir, instanceKey: e.componentInstanceKey, verify: e.verify })),
    );
    const nonInteractive = this.isNonInteractive();
    const byId = new Map(selected.map((e) => [e.id, e]));
    const candidates: TrustCandidate[] = groups.map((g) => ({
      key: trustKey(projectRoot, g.packageDir, g.script),
      packageLabel: byId.get(g.memberIds[0])!.scope,
      script: g.script,
      absPath: path.resolve(g.packageDir, g.script),
    }));
    const trusted = await confirmTrust(candidates, {
      projectRoot,
      yes: this.options.yes,
      nonInteractive,
      prompt: this.options.prompt,
    });

    for (const group of groups) {
      await this.runGroup(group, byId, all, values, valueOf, resultsById, trusted, deps);
    }

    const results = selected.map((e) => resultsById.get(e.id)!);
    const summary = emptySummary();
    for (const r of results) summary[r.status] += 1;
    return { schemaVersion: 1, env, nonInteractive, results, summary };
  }

  private async runGroup(
    group: VerifyGroup,
    byId: Map<string, DoctorEntry>,
    all: DoctorEntry[],
    values: Map<string, string | undefined>,
    valueOf: (e: DoctorEntry) => Promise<string | undefined>,
    resultsById: Map<string, DoctorResult>,
    trusted: Map<string, string>,
    deps: DoctorDeps,
  ): Promise<void> {
    const { projectRoot, env } = this.options;
    const members = group.memberIds.map((id) => byId.get(id)!);
    const key = trustKey(projectRoot, group.packageDir, group.script);
    const apply = (status: DoctorResult['status'], message: string, durationMs?: number) => {
      // missing members keep their own "missing" status; only members that have a value take the group result
      for (const m of members) if (values.get(m.id)) Object.assign(resultsById.get(m.id)!, { status, message, durationMs });
    };
    if (!trusted.has(key)) {
      return apply('untrusted', 'verify script not trusted in this project; re-run with --yes to trust it');
    }

    // Every user-provided value of the package goes into the script's environment, filtered or not.
    const siblings = all.filter((e) => e.packageDir === group.packageDir && e.componentInstanceKey === group.instanceKey);
    const envValues: Record<string, string> = {};
    const secretValues: string[] = [];
    for (const s of siblings) {
      const v = await valueOf(s);
      if (!v) continue;
      envValues[s.name] = v;
      if (s.kind === 'secret') secretValues.push(v);
    }
    const absent = members.filter((m) => !values.get(m.id));
    if (absent.length > 0) {
      return apply('unverified', `verify not run: value ${absent.map((a) => a.name).join(', ')} is missing`);
    }

    const expectedHash = trusted.get(key);
    const result = await deps.runVerify({
      expectedHash,
      packageDir: group.packageDir,
      script: group.script,
      name: members[0].name,
      env,
      projectRoot,
      values: envValues,
      secretValues,
      timeoutSeconds: this.options.timeoutSeconds ?? group.timeoutSeconds,
      timeoutMs: this.options.timeoutMs,
    });
    apply(result.status, result.message, result.durationMs);
  }
}

function stringDefault(v: unknown): string | undefined {
  return v === undefined || v === null ? undefined : String(v);
}

