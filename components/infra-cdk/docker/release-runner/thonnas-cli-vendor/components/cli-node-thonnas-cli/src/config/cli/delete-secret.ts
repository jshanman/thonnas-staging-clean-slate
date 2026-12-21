import { SecretProviderRegistry } from '../resolution/secret-provider-registry';
import { resolveProjectRoot } from '../utils/fs-helpers';
import {
  ambiguousMessage,
  loadSecretTargets,
  requestFor,
  selectTargets,
  unknownKeyMessage,
} from './secret-targets';

// @intent `thonnas config delete-secret <key>`: remove the secret from every provider that holds it and can delete (AC-5.6)

export interface DeleteSecretContext {
  projectRoot?: string;
  key: string;
  env?: string;
  component?: string;
  module?: string;
  yes?: boolean;
  nonInteractive?: boolean;
  registry?: SecretProviderRegistry;
  prompt?: (message: string) => Promise<string>;
  log?: (line: string) => void;
}

export interface DeleteSecretResult {
  success: true;
  env: string;
  name: string;
  scope: string;
  held: string[];
  deletedFrom: string[];
  /** Holders that cannot delete (for example a process environment variable). */
  notDeletable: string[];
}

export async function handleDeleteSecret(ctx: DeleteSecretContext): Promise<DeleteSecretResult> {
  const projectRoot = await resolveProjectRoot(ctx.projectRoot ?? process.cwd());
  const env = ctx.env ?? 'development';
  const key = ctx.key?.trim();
  if (!key) throw new Error('A secret key is required: thonnas config delete-secret <key> --env <env>.');
  const log = ctx.log ?? ((l: string) => console.log(l));
  const all = await loadSecretTargets(projectRoot, env);
  const filter = { key, component: ctx.component, module: ctx.module };
  const matches = selectTargets(all, filter);
  if (matches.length === 0) throw new Error(unknownKeyMessage(all, key, filter));
  if (matches.length > 1) throw new Error(ambiguousMessage(key, matches));
  const target = matches[0];
  const registry = ctx.registry ?? (await SecretProviderRegistry.create(projectRoot));
  const request = requestFor(target, env);

  const holders = await registry.holders(request);
  const held = holders.map((h) => h.id);
  const deletable = holders.filter((h) => h.canDelete).map((h) => h.id);
  const notDeletable = holders.filter((h) => !h.canDelete).map((h) => h.id);
  const result: DeleteSecretResult = { success: true, env, name: target.name, scope: target.scope, held, deletedFrom: [], notDeletable };
  if (held.length === 0) {
    log(`${target.name} (${env}) is not set; nothing to delete.`);
    return result;
  }
  if (deletable.length > 0 && !ctx.yes) {
    if (ctx.nonInteractive || !ctx.prompt) {
      throw new Error(`Refusing to delete ${target.name} without confirmation. Re-run with --yes.`);
    }
    const answer = (await ctx.prompt(`Delete ${target.name} for ${target.scope} (${env}) from ${deletable.join(', ')}? [y/N] `)).trim().toLowerCase();
    if (answer !== 'y' && answer !== 'yes') {
      log('Cancelled; nothing was deleted.');
      return result;
    }
  }
  result.deletedFrom = await registry.deleteFromHolders(request);
  if (result.deletedFrom.length > 0) log(`Deleted ${target.name} (${env}) from ${result.deletedFrom.join(', ')}.`);
  if (notDeletable.length > 0) {
    log(`${target.name} is also provided by ${notDeletable.join(', ')}, which thonnas cannot delete (for example an environment variable); unset it yourself.`);
  }
  return result;
}

