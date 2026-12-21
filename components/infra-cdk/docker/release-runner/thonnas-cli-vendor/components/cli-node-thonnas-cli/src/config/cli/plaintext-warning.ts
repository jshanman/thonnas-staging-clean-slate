import { SecretProviderRegistry } from '../resolution/secret-provider-registry';
import { OS_KEYCHAIN_PROVIDER_ID } from '../resolution/keychain/provider';
import { loadSecretTargets, requestFor } from './secret-targets';

// @intent AC-6.5: plaintext values keep resolving, with one warning (never a name or value) pointing at migrate-secrets

const warnedEnvs = new Set<string>();

export interface PlaintextWarningOptions {
  projectRoot: string;
  env: string;
  registry?: SecretProviderRegistry;
  warn?: (line: string) => void;
  /** Test hook: warn again for an env already warned about in this process. */
  force?: boolean;
}

// @intent Count declared secrets held only by plaintext-at-rest providers while the keychain serves this env; silent otherwise
export async function warnPlaintextSecrets(options: PlaintextWarningOptions): Promise<number> {
  const { projectRoot, env } = options;
  if (!options.force && warnedEnvs.has(env)) return 0;
  try {
    const registry = options.registry ?? (await SecretProviderRegistry.create(projectRoot));
    if (!registry.hasProvider(OS_KEYCHAIN_PROVIDER_ID, env) || !(await registry.providerAvailable(OS_KEYCHAIN_PROVIDER_ID))) return 0;
    let count = 0;
    for (const target of await loadSecretTargets(projectRoot, env)) {
      const holders = await registry.holders(requestFor(target, env));
      if (holders.some((h) => h.insecureAtRest) && !holders.some((h) => h.id === OS_KEYCHAIN_PROVIDER_ID)) count += 1;
    }
    if (count === 0) return 0;
    warnedEnvs.add(env);
    const keeps = await registry.keepsSecretsOutOfFiles(env);
    const tail = keeps
      ? ` Newly generated .env.${env} files no longer contain secrets; \`thonnas start\` injects them from the keychain.`
      : ` THONNAS_PLAINTEXT_SECRET_FILES=1 is set, so \`thonnas config resolve\` keeps writing secrets into .env.${env} (gitignored).`;
    (options.warn ?? ((l: string) => console.warn(l)))(
      `[thonnas] ${count} secret(s) for "${env}" are stored in plaintext on disk. Run \`thonnas config migrate-secrets --env ${env}\` to move them into the OS keychain.${tail}`,
    );
    return count;
  } catch {
    return 0; // a warning must never break resolve, setup or doctor
  }
}

