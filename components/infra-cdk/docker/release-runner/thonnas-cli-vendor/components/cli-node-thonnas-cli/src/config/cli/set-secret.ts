import { isCiEnv } from '../resolution/keychain/provider';
import { SecretProviderRegistry } from '../resolution/secret-provider-registry';
import { resolveProjectRoot } from '../utils/fs-helpers';
import { ConfigDoctor } from '../doctor/config-doctor';
import { createPrompt, type PromptHandler } from './handlers';
import { verifyEnteredValues, type TrackedValue } from './verify-after-setup';
import { normalizeVerify } from '../../lib/guide-verify';
import { readHiddenLine, readStdinValue } from '../../lib/hidden-prompt';
import {
  ambiguousMessage,
  loadSecretTargets,
  requestFor,
  selectTargets,
  unknownKeyMessage,
  type SecretTarget,
} from './secret-targets';

// @intent `thonnas config set-secret <key>`: store one declared secret through the env's secret provider, then offer its verify (AC-5.1-5.4, AC-5.7, P5)

export interface SetSecretContext {
  projectRoot?: string;
  key: string;
  env?: string;
  component?: string;
  module?: string;
  /** Read the value from stdin instead of prompting. */
  stdin?: boolean;
  /** Value on the command line: less safe (shell history, process list). */
  value?: string;
  noVerify?: boolean;
  json?: boolean;
  nonInteractive?: boolean;
  // test and embedding hooks
  registry?: SecretProviderRegistry;
  readHidden?: (promptText: string) => Promise<string>;
  readStdin?: () => Promise<string>;
  prompt?: PromptHandler;
  isTty?: boolean;
  isCi?: boolean;
  log?: (line: string) => void;
  warn?: (line: string) => void;
}

export interface SetSecretResult {
  success: true;
  env: string;
  name: string;
  scope: string;
  provider: string;
  verify: 'not-offered' | 'offered';
}

export async function handleSetSecret(ctx: SetSecretContext): Promise<SetSecretResult> {
  const projectRoot = await resolveProjectRoot(ctx.projectRoot ?? process.cwd());
  const env = ctx.env ?? 'development';
  const key = ctx.key?.trim();
  if (!key) throw new Error('A secret key is required: thonnas config set-secret <key> --env <env>.');
  const log = ctx.log ?? ((l: string) => console.log(l));
  const warn = ctx.warn ?? ((l: string) => console.error(l));
  const isCi = ctx.isCi ?? isCiEnv();
  const isTty = ctx.isTty ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);

  const all = await loadSecretTargets(projectRoot, env);
  const filter = { key, component: ctx.component, module: ctx.module };
  const matches = selectTargets(all, filter);
  if (matches.length === 0) throw new Error(unknownKeyMessage(all, key, filter));
  if (matches.length > 1) throw new Error(ambiguousMessage(key, matches));
  const target = matches[0];

  // Value source (AC-5.2): hidden prompt by default, --stdin for scripts, --value discouraged
  let value: string;
  let stdinConsumed = false;
  if (ctx.value !== undefined) {
    if (isCi || ctx.json) {
      throw new Error('--value is not accepted with --json or in CI because the value would be exposed in logs and the process list. Pipe it with --stdin instead.');
    }
    warn('Warning: --value puts the secret in your shell history and the process list. Prefer the hidden prompt or --stdin.');
    value = ctx.value;
  } else if (ctx.stdin) {
    value = await (ctx.readStdin ?? (() => readStdinValue()))();
    stdinConsumed = true;
  } else if (ctx.readHidden || isTty) {
    value = await (ctx.readHidden ?? ((text: string) => readHiddenLine(text)))(`Value for ${target.name} (${env}): `);
  } else {
    throw new Error('No terminal to prompt on. Pipe the value with --stdin, for example: printf %s "$VALUE" | thonnas config set-secret ' + target.name + ' --env ' + env + ' --stdin');
  }
  if (!value) throw new Error('The secret value is empty; nothing was stored.');

  const registry = ctx.registry ?? (await SecretProviderRegistry.create(projectRoot));
  let provider: string;
  try {
    provider = await registry.store({ ...requestFor(target, env), value });
  } catch (error) {
    // Backend's own activation hint is in the message; never fall back to the keychain for another env's backend (AC-5.7)
    throw new Error(`Could not store ${target.name} for "${env}": ${(error as Error).message}`);
  }

  const result: SetSecretResult = { success: true, env, name: target.name, scope: target.scope, provider, verify: 'not-offered' };
  if (!ctx.json) log(`Stored ${target.name} for ${target.scope} (${env}) in ${provider}.`);

  // Verify after storing (AC-5.4, P5): reuse the setup flow, one trust path
  const hasVerify = Boolean(normalizeVerify(target.verify));
  if (hasVerify && !ctx.noVerify) {
    const interactive = !ctx.nonInteractive && !isCi && !stdinConsumed && !ctx.json && (Boolean(ctx.prompt) || isTty);
    const tracked = await buildTracked(projectRoot, env, target, value, registry);
    const prompt = interactive ? (ctx.prompt ?? createPrompt()) : undefined;
    try {
      await verifyEnteredValues(tracked, {
        env,
        projectRoot,
        prompt,
        nonInteractive: !interactive,
        promptIsTerminal: !ctx.prompt,
        log: ctx.json ? () => undefined : log,
      });
      result.verify = interactive ? 'offered' : 'not-offered';
    } finally {
      if (!ctx.prompt) prompt?.close?.();
    }
  }
  return result;
}

// @intent The entered value plus the other user-provided values of the same package instance, so the verify env is complete
async function buildTracked(
  projectRoot: string,
  env: string,
  target: SecretTarget,
  value: string,
  registry: SecretProviderRegistry,
): Promise<TrackedValue[]> {
  const doctor = new ConfigDoctor(
    { projectRoot, env },
    {
      resolveSecret: async (entry) =>
        (
          await registry.resolve({
            componentKey: entry.componentKey,
            componentAlias: entry.componentAlias,
            componentInstanceKey: entry.componentInstanceKey,
            secretName: entry.name,
            env,
            componentDir: entry.componentDir,
          })
        )?.trim() || undefined,
    },
  );
  const { entries, deps } = await doctor.collect();
  const tracked: TrackedValue[] = [
    {
      name: target.name,
      kind: 'secret',
      scope: target.scope,
      packageDir: target.packageDir,
      verify: target.verify,
      value,
      instanceKey: target.componentInstanceKey,
      entered: true,
      store: async (next) => {
        await registry.store({ ...requestFor(target, env), value: next });
      },
    },
  ];
  for (const entry of entries) {
    if (entry.componentInstanceKey !== target.componentInstanceKey || entry.packageDir !== target.packageDir) continue;
    if (entry.kind === 'secret' && entry.name === target.name && (entry.moduleAlias ?? '') === (target.moduleAlias ?? '')) continue;
    const sibling = entry.kind === 'secret' ? await deps.resolveSecret(entry) : await deps.resolveConfig(entry);
    if (sibling === undefined) continue;
    tracked.push({
      name: entry.name,
      kind: entry.kind,
      scope: entry.scope,
      packageDir: entry.packageDir,
      verify: entry.verify,
      value: sibling,
      instanceKey: entry.componentInstanceKey,
      entered: false,
      store: async () => undefined,
    });
  }
  return tracked;
}

