// @intent Full-environment teardown support. `cdk destroy --all` only knows the stacks the LOCAL
// project synthesizes right now; anything a previous apply created that the current synth no longer
// produces (a removed component, a renamed strategy, a different checkout) is silently left running.
// This module finds every stack that belongs to a project/env by what is actually in CloudFormation
// (stack tags written by apply, with a name-prefix fallback for stacks created before tagging), lifts
// stack termination protection, and deletes stacks in export/import dependency order.
import {
  CloudFormationClient,
  DeleteStackCommand,
  DescribeStackEventsCommand,
  DescribeStacksCommand,
  ListImportsCommand,
  UpdateTerminationProtectionCommand,
  waitUntilStackDeleteComplete,
  type Stack,
} from '@aws-sdk/client-cloudformation';
import type { EnvProfile } from '../cdk/env-profiles';

export const TAG_PROJECT = 'thonnas:project';
export const TAG_ENV = 'thonnas:env';
export const TAG_DEPLOY_SLUG = 'thonnas:deploy-slug';

export interface EnvStackIdentity {
  /** Sanitized project key used in stack names ('' when the project deploys unprefixed). */
  project: string;
  env: string;
  /** Sanitized deploy slug ('' for an unslugged deploy). */
  deploySlug: string;
  /** Every stack-name prefix this env uses (service, networking, wiring, compose-host scopes). */
  stackPrefixes: string[];
  /**
   * Env-scoped stacks (Networking, Wiring) that every deploy slug of this project+env deploys into.
   * Each apply re-tags them with its own slug, so their slug tag says who applied LAST, not who owns them.
   */
  sharedStackNames?: string[];
}

export interface EnvStack {
  name: string;
  status: string;
  terminationProtection: boolean;
  /** 'tag' = carries this env's thonnas:* stack tags; 'prefix' = untagged, matched by name only. */
  matchedBy: 'tag' | 'prefix';
  exports: string[];
}

export interface StackDeleteClients {
  cfn: Pick<CloudFormationClient, 'send'>;
  /** Injectable so tests do not poll AWS. Rejects when the stack ends in DELETE_FAILED. */
  waitStackDeleted?: (stackName: string) => Promise<void>;
  log?: (message: string) => void;
}

export interface StackDeleteResult {
  deleted: string[];
  /** Not attempted: a stack outside this run still imports one of its exports. */
  deferred: { name: string; importers: string[] }[];
  failed: { name: string; reason: string }[];
}

/** @intent One identity for apply (tagging) and destroy (discovery), derived from the same profile that names the stacks. */
/**
 * `projectName` is the project's resolved name (THONNAS_PROJECT_NAME, project/config.json, else the
 * thonnas-package.json name) -- NOT the stack-name prefix, which is empty for projects that deploy
 * unprefixed. Two unprefixed projects in one account must still be told apart by their tags.
 */
export function envStackIdentity(profile: EnvProfile, projectName?: string): EnvStackIdentity {
  const resolved = (projectName ?? '').trim().replace(/[^a-zA-Z0-9 _.:/=+@-]/g, '-').slice(0, 128);
  return {
    project: resolved || profile.projectKey || '',
    env: profile.envKey,
    deploySlug: profile.deploySlug ?? '',
    stackPrefixes: [
      ...new Set([profile.stackPrefix, profile.networkingStackPrefix, profile.wiringStackPrefix, profile.composeHostStackPrefix]),
    ],
    sharedStackNames: [`${profile.networkingStackPrefix}Networking`, `${profile.wiringStackPrefix}Wiring`],
  };
}

/** @intent Stack tags apply passes to `cdk deploy --tags` so destroy can find every stack it created. */
export function envStackTags(identity: Pick<EnvStackIdentity, 'project' | 'env' | 'deploySlug'>): Record<string, string> {
  const tags: Record<string, string> = { [TAG_ENV]: identity.env };
  if (identity.project) tags[TAG_PROJECT] = identity.project;
  if (identity.deploySlug) tags[TAG_DEPLOY_SLUG] = identity.deploySlug;
  return tags;
}

// Stack names that follow a prefix directly; every other stack is `{prefix}{component-key}{Suffix}`.
const FIXED_STACK_NAMES = new Set(['Networking', 'Wiring', 'ComposeHost', 'EdgeNlb', 'ReleaseRunner', 'EventsBus', 'GithubOidc']);

/**
 * @intent Name-only match for stacks created before apply tagged them. `stackPrefixes[0]` is this
 * deployment's own prefix; the rest are the wider env-scoped prefixes of shared stacks.
 * - Own prefix: `{prefix}` alone is not enough -- `ProjStaging` is also a prefix of a slugged sibling's
 *   `ProjStagingFeat1api-goService`. Our own stacks continue with a lowercase component key or one fixed
 *   name; a sibling's continues with its PascalCase slug, so it is rejected.
 * - Wider prefixes: only the fixed shared names. A slugged deploy's networking prefix IS the unslugged
 *   env's own prefix, so anything more would claim every untagged stack of the unslugged env.
 */
export function isOwnStackName(name: string, stackPrefixes: string[]): boolean {
  return stackPrefixes.some((prefix, index) => {
    if (!prefix || !name.startsWith(prefix)) return false;
    const rest = name.slice(prefix.length);
    return FIXED_STACK_NAMES.has(rest) || (index === 0 && /^[a-z]/.test(rest));
  });
}

function classify(stack: Stack, identity: EnvStackIdentity): EnvStack['matchedBy'] | undefined {
  const tags = Object.fromEntries((stack.Tags ?? []).map((t) => [t.Key ?? '', t.Value ?? '']));
  if (TAG_ENV in tags) {
    // A tagged stack is authoritative: another env/project/slug's stack is never ours, whatever its name.
    const shared = identity.sharedStackNames?.includes(stack.StackName ?? '') ?? false;
    const same =
      tags[TAG_ENV] === identity.env &&
      (tags[TAG_PROJECT] ?? '') === identity.project &&
      (shared || (tags[TAG_DEPLOY_SLUG] ?? '') === identity.deploySlug);
    return same ? 'tag' : undefined;
  }
  return isOwnStackName(stack.StackName ?? '', identity.stackPrefixes) ? 'prefix' : undefined;
}

export interface ForeignStack {
  name: string;
  /** The identity its tags claim, e.g. `project=other env=staging slug=feat1`. */
  owner: string;
}

/**
 * @intent A stack this project would name itself, but whose thonnas:* tags say another project, env or
 * deploy slug created it. Names can collide (two unprefixed projects, a reused slug); tags record who
 * actually applied. The caller must stop rather than delete someone else's stack or its data.
 */
export async function findStacksOwnedByAnother(
  cfn: Pick<CloudFormationClient, 'send'>,
  identity: EnvStackIdentity,
  stackNames: Set<string>,
): Promise<ForeignStack[]> {
  const foreign: ForeignStack[] = [];
  let nextToken: string | undefined;
  do {
    const page = await cfn.send(new DescribeStacksCommand({ NextToken: nextToken }));
    for (const stack of page.Stacks ?? []) {
      if (!stack.StackName || !stackNames.has(stack.StackName) || stack.StackStatus === 'DELETE_COMPLETE') continue;
      const tags = Object.fromEntries((stack.Tags ?? []).map((t) => [t.Key ?? '', t.Value ?? '']));
      if (!(TAG_ENV in tags) || classify(stack, identity) === 'tag') continue;
      foreign.push({
        name: stack.StackName,
        owner: `project=${tags[TAG_PROJECT] || '(none)'} env=${tags[TAG_ENV]} slug=${tags[TAG_DEPLOY_SLUG] || '(none)'}`,
      });
    }
    nextToken = page.NextToken;
  } while (nextToken);
  return foreign;
}

/**
 * @intent Other deployments of the SAME project+env (the unslugged one, or another deploy slug) that are
 * still live. They sit in this env's shared Networking/Wiring -- often without importing any export (an
 * ECS service joins Wiring's cluster by name) -- so the shared stacks must stay while any exists.
 */
export async function findSiblingDeploymentStacks(cfn: Pick<CloudFormationClient, 'send'>, identity: EnvStackIdentity): Promise<string[]> {
  const siblings: string[] = [];
  const shared = new Set(identity.sharedStackNames ?? []);
  let nextToken: string | undefined;
  do {
    const page = await cfn.send(new DescribeStacksCommand({ NextToken: nextToken }));
    for (const stack of page.Stacks ?? []) {
      if (!stack.StackName || stack.StackStatus === 'DELETE_COMPLETE' || shared.has(stack.StackName)) continue;
      const tags = Object.fromEntries((stack.Tags ?? []).map((t) => [t.Key ?? '', t.Value ?? '']));
      if (tags[TAG_ENV] !== identity.env || (tags[TAG_PROJECT] ?? '') !== identity.project) continue;
      if ((tags[TAG_DEPLOY_SLUG] ?? '') !== identity.deploySlug) siblings.push(stack.StackName);
    }
    nextToken = page.NextToken;
  } while (nextToken);
  return siblings;
}

/** @intent Every live stack of this project/env in the client's region, from CloudFormation itself. */
export async function discoverEnvStacks(cfn: Pick<CloudFormationClient, 'send'>, identity: EnvStackIdentity): Promise<EnvStack[]> {
  const found: EnvStack[] = [];
  let nextToken: string | undefined;
  do {
    const page = await cfn.send(new DescribeStacksCommand({ NextToken: nextToken }));
    for (const stack of page.Stacks ?? []) {
      if (!stack.StackName || stack.StackStatus === 'DELETE_COMPLETE') continue;
      const matchedBy = classify(stack, identity);
      if (!matchedBy) continue;
      found.push({
        name: stack.StackName,
        status: stack.StackStatus ?? 'UNKNOWN',
        terminationProtection: Boolean(stack.EnableTerminationProtection),
        matchedBy,
        exports: (stack.Outputs ?? []).map((o) => o.ExportName).filter((e): e is string => Boolean(e)),
      });
    }
    nextToken = page.NextToken;
  } while (nextToken);
  return found;
}

/** @intent Loud, explicit drift report: stacks in AWS for this env that the local synth does not produce. */
export function formatStackMismatchWarning(unknown: EnvStack[]): string[] {
  if (unknown.length === 0) return [];
  const lines = [
    `⚠ ${unknown.length} stack(s) in AWS belong to this environment but are NOT produced by the local project's synth (cdk destroy alone would leave them running):`,
  ];
  for (const s of unknown) {
    lines.push(`  - ${s.name} [${s.status}] (${s.matchedBy === 'tag' ? 'thonnas:* stack tags' : 'untagged; matched by stack-name prefix'})`);
  }
  return lines;
}

/** @intent Termination protection must be lifted before DeleteStack is even accepted; say so explicitly. */
export async function liftTerminationProtection(stacks: EnvStack[], clients: StackDeleteClients): Promise<string[]> {
  const lifted: string[] = [];
  for (const stack of stacks.filter((s) => s.terminationProtection)) {
    await clients.cfn.send(new UpdateTerminationProtectionCommand({ StackName: stack.name, EnableTerminationProtection: false }));
    clients.log?.(`[destroy] ${stack.name}: termination protection was enabled; disabled it so the stack can be deleted.`);
    lifted.push(stack.name);
  }
  return lifted;
}

const isMissingExport = (error: unknown): boolean => /is not imported by any stack|does not exist/i.test((error as Error)?.message ?? '');

export async function liveImporters(cfn: Pick<CloudFormationClient, 'send'>, stack: EnvStack): Promise<string[]> {
  const importers = new Set<string>();
  for (const exportName of stack.exports) {
    let nextToken: string | undefined;
    try {
      do {
        const page = await cfn.send(new ListImportsCommand({ ExportName: exportName, NextToken: nextToken }));
        for (const name of page.Imports ?? []) importers.add(name);
        nextToken = page.NextToken;
      } while (nextToken);
    } catch (error) {
      // ListImports throws (not an empty list) when nothing imports the export.
      if (!isMissingExport(error)) throw error;
    }
  }
  importers.delete(stack.name);
  return [...importers];
}

async function deleteFailureReason(cfn: Pick<CloudFormationClient, 'send'>, stackName: string, fallback: string): Promise<string> {
  try {
    const events = await cfn.send(new DescribeStackEventsCommand({ StackName: stackName }));
    const reasons = (events.StackEvents ?? [])
      .filter((e) => e.ResourceStatus === 'DELETE_FAILED' && e.ResourceStatusReason)
      .slice(0, 5)
      .map((e) => `${e.LogicalResourceId}: ${e.ResourceStatusReason}`);
    if (reasons.length) return reasons.join('; ');
  } catch {
    // events are a diagnostic aid only
  }
  return fallback;
}

/**
 * @intent Delete stacks importers-first. A stack is only attempted once no live stack imports its
 * exports, so "Cannot delete export ... as it is in use" cannot happen; a stack still imported by
 * something outside this set is returned as deferred (the caller deletes that importer, then calls again).
 * A stack that fails is retried once after the rest: non-export dependencies (a security group another
 * stack's resource references) clear when the other stack goes.
 */
/**
 * `last` names stacks (the env's Networking/Wiring) that everything else lives in without importing an
 * export -- an ECS service sits in Wiring's cluster by name. They wait until no other stack is left.
 */
export async function deleteStacksInDependencyOrder(
  stacks: EnvStack[],
  clients: StackDeleteClients,
  options: { last?: string[] } = {},
): Promise<StackDeleteResult> {
  const last = new Set(options.last ?? []);
  const result: StackDeleteResult = { deleted: [], deferred: [], failed: [] };
  const wait =
    clients.waitStackDeleted ??
    (async (stackName: string) => {
      await waitUntilStackDeleteComplete({ client: clients.cfn as CloudFormationClient, maxWaitTime: 3600 }, { StackName: stackName });
    });
  let remaining = [...stacks];
  const failures = new Map<string, string>();
  const retried = new Set<string>();

  while (remaining.length) {
    const blockedBy = new Map<string, string[]>();
    for (const stack of remaining) blockedBy.set(stack.name, await liveImporters(clients.cfn, stack));
    const unblocked = remaining.filter((s) => (blockedBy.get(s.name) ?? []).length === 0);
    const tenants = unblocked.filter((s) => !last.has(s.name));
    // Hold the shared stacks back while any tenant stack remains, blocked or not.
    const ready = tenants.length || remaining.some((s) => !last.has(s.name)) ? tenants : unblocked;
    if (ready.length === 0) {
      for (const s of remaining) result.deferred.push({ name: s.name, importers: blockedBy.get(s.name) ?? [] });
      break;
    }
    const next: EnvStack[] = remaining.filter((s) => !ready.includes(s));
    for (const stack of ready) {
      clients.log?.(`[destroy] Deleting stack ${stack.name}`);
      try {
        await clients.cfn.send(new DeleteStackCommand({ StackName: stack.name }));
        await wait(stack.name);
        result.deleted.push(stack.name);
        failures.delete(stack.name);
      } catch (error) {
        failures.set(stack.name, await deleteFailureReason(clients.cfn, stack.name, (error as Error).message));
        // Each stack is attempted at most twice, so the loop always ends.
        if (!retried.has(stack.name)) {
          retried.add(stack.name);
          next.push(stack);
        }
      }
    }
    remaining = next;
  }

  for (const [name, reason] of failures) result.failed.push({ name, reason });
  return result;
}

