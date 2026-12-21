/**
 * @usecase Project@1.0.0
 * @action run_conformance
 *
 * FEAT-010 phase 3 (AC-12.2): pure analysis of the beacon template a provider writes with `beaconProvision --dry-run --out <dir>`. The file is a
 * CloudFormation-compatible JSON document (`Resources`, `Outputs`); other clouds must write the same shape until the contract grows.
 */

export interface CfnResource {
  Type: string;
  DeletionPolicy?: string;
  UpdateReplacePolicy?: string;
  Properties?: Record<string, unknown>;
}

export interface CfnTemplate {
  Resources?: Record<string, CfnResource>;
  Outputs?: Record<string, unknown>;
}

/** Resource types a beacon may use: a function, its schedule, roles, log group and the manifest bucket. Nothing else (no network, no compute that stays on). */
export const ALLOWED_RESOURCE_TYPES: readonly string[] = [
  'AWS::Lambda::Function',
  'AWS::Lambda::Permission',
  'AWS::Scheduler::Schedule',
  'AWS::Scheduler::ScheduleGroup',
  'AWS::IAM::Role',
  'AWS::IAM::Policy',
  'AWS::Logs::LogGroup',
  'AWS::S3::Bucket',
  'AWS::S3::BucketPolicy',
  'AWS::CDK::Metadata',
];

/** Actions a beacon role may hold: read-only describe and get calls, its own log writes, and the scheduler's invoke of this one function. */
const ALLOWED_ACTION = /^(cloudformation:DescribeStacks|ssm:GetParameter|s3:GetObject|logs:(CreateLogStream|PutLogEvents)|lambda:InvokeFunction)$/;

export function parseTemplate(text: string): CfnTemplate {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || typeof (parsed as CfnTemplate).Resources !== 'object') {
    throw new Error('the template has no Resources section');
  }
  return parsed as CfnTemplate;
}

export function resourcesOfType(template: CfnTemplate, type: string): Array<[string, CfnResource]> {
  return Object.entries(template.Resources ?? {}).filter(([, r]) => r.Type === type);
}

// @intent Resource types outside the allowlist (a VPC, a NAT gateway, an instance, a database, ...)
export function disallowedResources(template: CfnTemplate): string[] {
  return Object.entries(template.Resources ?? {})
    .filter(([, r]) => !ALLOWED_RESOURCE_TYPES.includes(r.Type))
    .map(([id, r]) => `${id} (${r.Type})`);
}

// @intent Any Retain or Snapshot policy would leave something behind after destroy
export function leftoverPolicies(template: CfnTemplate): string[] {
  const out: string[] = [];
  for (const [id, r] of Object.entries(template.Resources ?? {})) {
    for (const [key, value] of [['DeletionPolicy', r.DeletionPolicy], ['UpdateReplacePolicy', r.UpdateReplacePolicy]] as const) {
      if (value === 'Retain' || value === 'Snapshot' || value === 'RetainExceptOnCreate') out.push(`${id} ${key}=${value}`);
    }
  }
  return out;
}

const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]);

interface Statement {
  Effect?: string;
  Action?: unknown;
  NotAction?: unknown;
  Resource?: unknown;
  NotResource?: unknown;
}

// @intent The permission statements of a role (inline policies) or a policy resource; trust policies are not permissions of the function
function statementsOf(r: CfnResource): Statement[] {
  const documents =
    r.Type === 'AWS::IAM::Role'
      ? asArray(r.Properties?.Policies).map((p) => (p as { PolicyDocument?: unknown }).PolicyDocument)
      : r.Type === 'AWS::IAM::Policy'
        ? [r.Properties?.PolicyDocument]
        : [];
  return documents.flatMap((d) => asArray((d as { Statement?: unknown } | undefined)?.Statement) as Statement[]);
}

// @intent Every Allow statement of every role policy and policy resource (trust policies are not permissions of the function)
export function allowedActions(template: CfnTemplate): Array<{ resource: string; action: string }> {
  const out: Array<{ resource: string; action: string }> = [];
  const collect = (resource: string, document: unknown) => {
    for (const statement of asArray((document as { Statement?: unknown } | undefined)?.Statement)) {
      const s = statement as { Effect?: string; Action?: unknown };
      if (s.Effect !== 'Allow') continue;
      for (const action of asArray(s.Action)) out.push({ resource, action: String(action) });
    }
  };
  for (const [id, r] of Object.entries(template.Resources ?? {})) {
    if (r.Type === 'AWS::IAM::Role') {
      for (const policy of asArray(r.Properties?.Policies)) collect(id, (policy as { PolicyDocument?: unknown }).PolicyDocument);
    } else if (r.Type === 'AWS::IAM::Policy') {
      collect(id, r.Properties?.PolicyDocument);
    }
  }
  return out;
}

// @intent Everything that makes a beacon role broader than read-only: unlisted actions (any wildcard), NotAction/NotResource, a literal "*" resource,
// and attached managed policies (they can hold anything and are never inspected here)
export function disallowedActions(template: CfnTemplate): string[] {
  const problems = allowedActions(template)
    .filter(({ action }) => !ALLOWED_ACTION.test(action))
    .map(({ resource, action }) => `${resource}: ${action}`);
  for (const [id, r] of Object.entries(template.Resources ?? {})) {
    if (r.Type === 'AWS::IAM::Role' && asArray(r.Properties?.ManagedPolicyArns).length > 0) problems.push(`${id}: managed policies are attached (they are not inspected)`);
    for (const statement of statementsOf(r)) {
      if (statement.NotAction !== undefined || statement.NotResource !== undefined) problems.push(`${id}: a statement uses NotAction or NotResource`);
      if (statement.Effect === 'Allow' && asArray(statement.Resource).some((x) => x === '*')) problems.push(`${id}: a statement allows resource "*"`);
    }
  }
  return problems;
}

