import { SecretProviderRegistry } from '../resolution/secret-provider-registry';
import { resolveProjectRoot } from '../utils/fs-helpers';
import { loadSecretTargets, requestFor, selectTargets, type SecretTarget } from './secret-targets';

// @intent `thonnas config verify --env <env>`: every secret the project needs for an environment is set, before merge and deploy.
// Presence only, never the value, and nothing is created. Secrets are seeded per environment from a development machine with
// `thonnas config setup --env <env>`; the deploy host only resolves them, so a gap must surface here rather than as a failed release.

export interface VerifySecretsContext {
  projectRoot?: string;
  env?: string;
  component?: string;
  registry?: SecretProviderRegistry;
}

export interface MissingSecret {
  name: string;
  scope: string;
  /** How setup obtains it: a person provides it, or it is generated. */
  kind: 'user-provided' | 'generated';
}

export interface VerifySecretsResult {
  schemaVersion: 1;
  env: string;
  /** Required secrets looked at. */
  checked: number;
  /** Skipped because they are optional or have a default. */
  notRequired: number;
  missing: MissingSecret[];
  allSet: boolean;
}

// @intent Required means: not declared `required: false` and no default to fall back on
export function isRequiredSecret(target: Pick<SecretTarget, 'optional' | 'hasDefault'>): boolean {
  return !target.optional && !target.hasDefault;
}

export async function handleVerifySecrets(ctx: VerifySecretsContext): Promise<VerifySecretsResult> {
  const projectRoot = await resolveProjectRoot(ctx.projectRoot ?? process.cwd());
  const env = ctx.env ?? 'development';
  const all = selectTargets(await loadSecretTargets(projectRoot, env), { component: ctx.component });
  const required = all.filter(isRequiredSecret);
  const registry = ctx.registry ?? (await SecretProviderRegistry.create(projectRoot));
  const missing: MissingSecret[] = [];
  for (const target of required) {
    // @intent existsDetailed, not resolveDetailed: presence must not need permission to read the value (pre-merge CI roles cannot)
    const found = await registry.existsDetailed(requestFor(target, env));
    if (!found) missing.push({ name: target.name, scope: target.scope, kind: target.userProvided ? 'user-provided' : 'generated' });
  }
  // @intent A backend that could not be read must not look like "missing" (it would send people to re-create secrets that exist)
  const degraded = registry.degradedProviders();
  if (degraded.length > 0) throw new Error(degraded.map((d) => d.hint).join('\n'));
  return {
    schemaVersion: 1,
    env,
    checked: required.length,
    notRequired: all.length - required.length,
    missing,
    allSet: missing.length === 0,
  };
}

export function formatVerifySecrets(result: VerifySecretsResult): string[] {
  const lines = [`Checked ${result.checked} required secret(s) for ${result.env} (${result.notRequired} optional or defaulted, not checked).`];
  if (result.allSet) return [...lines, 'All required secrets are set.'];
  // @intent A slugged deployment reads its own secret first and otherwise inherits the env's, so "missing" means neither has it.
  // Setting it on the env serves every deploy slug; --deploy-slug sets it for this deployment only.
  const slug = process.env.THONNAS_DEPLOY_SLUG?.trim();
  const slugFlag = slug ? ` --deploy-slug ${slug}` : '';
  lines.push('', `Missing required secrets for ${result.env}${slug ? ` (deploy slug ${slug}: not set for it, and not set for ${result.env} to inherit)` : ''}:`);
  for (const m of result.missing) lines.push(`  ✖ ${m.scope}: ${m.name} (${m.kind})`);
  lines.push(
    '',
    'Secrets are created per environment from a development machine, before merge and deploy (the deploy host only resolves them):',
    `  1. Sign in to the secret backend for ${result.env} with credentials that can write secrets.`,
    slug
      ? `  2. thonnas config setup --env ${result.env}   (shared by ${result.env} and every deploy slug of it; add${slugFlag} to set it for this deployment only)`
      : `  2. thonnas config setup --env ${result.env}`,
    `  3. thonnas config verify --env ${result.env}${slugFlag}`,
  );
  return lines;
}

