import type { AggregatedMetadata } from './aggregate';
import {
  getProjectConfigValue,
  setProjectConfigValue,
  type ProjectConfigFile,
} from '../utils/project-config';
import type { GeneratorType, RegenerateFilter, RegenerateOptions } from '../types';
import { isGeneratedSourceType } from '../utils/source-type';

export interface DryRunPreviewEntry {
  componentKey: string;
  exportName: string;
  generatorType: GeneratorType;
}

// @intent Store generated config values in project/config.json (same file as user-provided).
// Secrets are NEVER stored here - only in the secret provider.
export class GeneratedConfigStore {
  constructor(
    private projectConfig: ProjectConfigFile,
    private env: string,
    private regenerateOptions: RegenerateOptions = { filterGroups: [] },
    /** When true, skip project/config.json read/write for generated values (deploy context overrides). */
    private bypassPersistentCache = false,
  ) {}

  // @intent Get cached generated value, respecting regenerate filters. Returns undefined if should regenerate.
  get(componentKey: string, exportName: string, generatorType: GeneratorType): string | undefined {
    if (this.bypassPersistentCache) {
      return undefined;
    }
    if (this.shouldRegenerate(componentKey, exportName, generatorType)) {
      return undefined;
    }
    return getProjectConfigValue(this.projectConfig, this.env, exportName);
  }

  // @intent Store generated value in project config (in-memory; caller must save)
  set(componentKey: string, exportName: string, value: string, _generatorType: GeneratorType): void {
    if (this.bypassPersistentCache) {
      return;
    }
    setProjectConfigValue(this.projectConfig, this.env, exportName, value);
  }

  // @intent Return list of values that would be regenerated (for --dry-run)
  getRegeneratePreview(aggregated: AggregatedMetadata): DryRunPreviewEntry[] {
    const preview: DryRunPreviewEntry[] = [];
    const { filterGroups } = this.regenerateOptions;
    if (filterGroups.length === 0) return preview;

    for (const [componentInstanceKey, exports] of aggregated.configExports.entries()) {
      const aggregate = aggregated.components.get(componentInstanceKey);
      const componentKey = aggregate?.componentKey ?? componentInstanceKey;
      for (const [exportName, entry] of exports) {
        if (!isGeneratedSourceType(entry.sourceType) || !entry.generator) continue;
        const existing = getProjectConfigValue(this.projectConfig, this.env, exportName);
        if (!existing) continue; // Nothing to regenerate
        const generatorType = entry.generator.type as GeneratorType;
        if (this.shouldRegenerate(componentKey, exportName, generatorType)) {
          preview.push({ componentKey, exportName, generatorType });
        }
      }
    }
    return preview.sort((a, b) => {
      const c = a.componentKey.localeCompare(b.componentKey);
      return c !== 0 ? c : a.exportName.localeCompare(b.exportName);
    });
  }

  private shouldRegenerate(
    componentKey: string,
    exportName: string,
    generatorType: GeneratorType,
  ): boolean {
    const { filterGroups } = this.regenerateOptions;
    if (filterGroups.length === 0) return false;
    for (const group of filterGroups) {
      const allMatch = group.every((f) => this.matchFilter(f, componentKey, exportName, generatorType));
      if (allMatch) return true;
    }
    return false;
  }

  private matchFilter(
    filter: RegenerateFilter,
    componentKey: string,
    exportName: string,
    generatorType: GeneratorType,
  ): boolean {
    switch (filter.filterType) {
      case 'all':
        return true;
      case 'type':
        return generatorType === filter.value;
      case 'component':
        return componentKey === filter.value;
      case 'key':
        return this.matchGlob(exportName, filter.value);
      default:
        return false;
    }
  }

  private matchGlob(value: string, pattern: string): boolean {
    const regexPattern = pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*');
    return new RegExp(`^${regexPattern}$`).test(value);
  }
}

