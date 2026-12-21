import path from 'node:path';
import type { ConfigImportEntry, ConfigExportEntry, ThonnasSecretImport, ThonnasSecretExport, ConfigInternalEntry, SecretInternalEntry } from '../types';

/** Internal: extended config import with module context for preferences provider */
export interface ConfigImportWithContext extends ConfigImportEntry {
  _moduleAlias?: string;
}
import { loadConfigMetadata, loadSecretsMetadata } from '../discovery/metadata-loader';
import { ComponentRegistry } from '../discovery/component-registry';
import { buildComponentInstanceKey } from '../utils/component-instance';

export interface ComponentAggregate {
  componentKey: string;
  componentAlias?: string;
  configImports: ConfigImportWithContext[];
  secretImports: ThonnasSecretImport[];
  configInternal: ConfigInternalEntry[];
  secretInternal: SecretInternalEntry[];
}

export const ROOT_ALIAS = '__root__';

// @intent Detect if config has env-scoped blocks (e.g. beta, release) so we don't overwrite generated infra config with primary-only
const hasEnvScopedBlocks = (config: Record<string, unknown>): boolean => {
  const envLike = ['development', 'beta', 'staging', 'production', 'release'];
  return envLike.some((env) => config[env] != null && typeof config[env] === 'object');
};

export interface AggregatedMetadata {
  components: Map<string, ComponentAggregate>;
  configExports: Map<string, Map<string, ConfigExportEntry>>;
  secretExports: Map<string, Map<string, ThonnasSecretExport>>;
  configTrees: Map<string, Map<string, Record<string, unknown>>>;
  secretTrees: Map<string, Map<string, Record<string, unknown>>>;
}

// @intent Merge config + secret metadata so multiple flows (resolve/setup) can iterate consistently
export const aggregateComponentMetadata = (
  configMetadata: Awaited<ReturnType<typeof loadConfigMetadata>>,
  secretsMetadata: Awaited<ReturnType<typeof loadSecretsMetadata>>,
): AggregatedMetadata => {
  const aggregates = new Map<string, ComponentAggregate>();
  const configExports = new Map<string, Map<string, ConfigExportEntry>>();
  const secretExports = new Map<string, Map<string, ThonnasSecretExport>>();
  const configTrees = new Map<string, Map<string, Record<string, unknown>>>();
  const secretTrees = new Map<string, Map<string, Record<string, unknown>>>();

  const getAggregate = (instanceKey: string, componentKey: string, componentAlias?: string): ComponentAggregate => {
    if (!aggregates.has(instanceKey)) {
      aggregates.set(instanceKey, {
        componentKey,
        componentAlias,
        configImports: [],
        secretImports: [],
        configInternal: [],
        secretInternal: [],
      });
    }
    return aggregates.get(instanceKey)!;
  };

  const getAliasMap = (store: Map<string, Map<string, Record<string, unknown>>>, instanceKey: string) => {
    if (!store.has(instanceKey)) {
      store.set(instanceKey, new Map());
    }
    return store.get(instanceKey)!;
  };

  configMetadata.forEach((meta) => {
    const instanceKey = buildComponentInstanceKey(meta.componentKey, meta.componentAlias);
    const aggregate = getAggregate(instanceKey, meta.componentKey, meta.componentAlias);
    aggregate.configImports.push(...meta.data.imports.map((imp) => ({ ...imp, _moduleAlias: meta.moduleAlias })));
    const configPackageDir = path.dirname(meta.filePath);
    if (meta.data.internal) {
      aggregate.configInternal.push(...meta.data.internal.map((e) => ({ ...e, packageDir: configPackageDir, moduleAlias: meta.moduleAlias })));
    }
    if (!configExports.has(instanceKey)) {
      configExports.set(instanceKey, new Map());
    }
    meta.data.exports.forEach((exportEntry) => {
      const entry = { ...exportEntry, moduleAlias: meta.moduleAlias, packageDir: configPackageDir };
      const map = configExports.get(instanceKey)!;
      const existing = map.get(entry.name);
      if (existing && existing.componentKey !== entry.componentKey) {
        throw new Error(
          `Duplicate config export "${entry.name}": already exported by "${existing.componentKey}", also exported by "${entry.componentKey ?? meta.componentKey}". Each export name must be unique across components.`,
        );
      }
      map.set(entry.name, entry);
    });
    if (meta.data.config) {
      const aliasMap = getAliasMap(configTrees, instanceKey);
      const alias = meta.moduleAlias ?? ROOT_ALIAS;
      const existing = aliasMap.get(alias);
      const incoming = meta.data.config as Record<string, unknown>;
      // Don't overwrite env-scoped config (e.g. from infra-cdk generated) with primary-only config when we have multiple metadata entries for the same component
      if (
        existing &&
        typeof existing === 'object' &&
        hasEnvScopedBlocks(existing as Record<string, unknown>) &&
        !hasEnvScopedBlocks(incoming)
      ) {
        // Keep existing (e.g. generated) config
      } else {
        aliasMap.set(alias, meta.data.config);
      }
    }
  });

  secretsMetadata.forEach((meta) => {
    const instanceKey = buildComponentInstanceKey(meta.componentKey, meta.componentAlias);
    const aggregate = getAggregate(instanceKey, meta.componentKey, meta.componentAlias);
    aggregate.secretImports.push(...meta.data.imports);
    const secretPackageDir = path.dirname(meta.filePath);
    if (meta.data.internal) {
      aggregate.secretInternal.push(...meta.data.internal.map((e) => ({ ...e, packageDir: secretPackageDir, moduleAlias: meta.moduleAlias })));
    }
    if (!secretExports.has(instanceKey)) {
      secretExports.set(instanceKey, new Map());
    }
    meta.data.exports.forEach((exportEntry) => {
      const entry = { ...exportEntry, moduleAlias: meta.moduleAlias, packageDir: secretPackageDir };
      secretExports.get(instanceKey)!.set(entry.name, entry);
    });
    if (meta.data.config) {
      const aliasMap = getAliasMap(secretTrees, instanceKey);
      aliasMap.set(meta.moduleAlias ?? ROOT_ALIAS, meta.data.config);
    }
  });

  return {
    components: aggregates,
    configExports,
    secretExports,
    configTrees,
    secretTrees,
  };
};

export type AggregatedMetadataResult = AggregatedMetadata;

export const loadAggregatedMetadata = async (projectRoot: string) => {
  const registry = await ComponentRegistry.load(projectRoot);
  const configMetadata = await loadConfigMetadata(registry, projectRoot);
  const secretsMetadata = await loadSecretsMetadata(registry, projectRoot);
  return {
    registry,
    aggregated: aggregateComponentMetadata(configMetadata, secretsMetadata),
  };
};


