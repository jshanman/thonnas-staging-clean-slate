/**
 * Item Filter Service
 * 
 * Filters discovered components and modules based on CLI options.
 */

import { DiscoveredItem } from '../types';

export interface FilterOptions {
  /** Specific component names to include (undefined = all) */
  components?: string[];
  /** Specific module names to include in component/module format (undefined = all) */
  modules?: string[];
}

/**
 * Filters discovered items based on CLI options
 */
export class ItemFilter {
  constructor(private readonly options: FilterOptions) {}

  /**
   * Filter items based on --components and --modules flags
   * 
   * If neither flag is set, all items are included.
   * If --components is set, only those components (and their modules) are included.
   * If --modules is set, only those specific modules are included.
   */
  filter(items: DiscoveredItem[]): DiscoveredItem[] {
    // If no filters, return all
    if (!this.hasFilters()) {
      return items;
    }

    return items.filter(item => this.shouldInclude(item));
  }

  /**
   * Check if any filters are active
   */
  private hasFilters(): boolean {
    const hasComponents = Boolean(this.options.components && this.options.components.length > 0);
    const hasModules = Boolean(this.options.modules && this.options.modules.length > 0);
    return hasComponents || hasModules;
  }

  /**
   * Check if an item should be included based on filters
   */
  private shouldInclude(item: DiscoveredItem): boolean {
    if (item.type === 'component') {
      return this.shouldIncludeComponent(item);
    } else {
      return this.shouldIncludeModule(item);
    }
  }

  /**
   * Check if a component should be included
   */
  private shouldIncludeComponent(item: DiscoveredItem): boolean {
    // If --components is set, only include those components
    if (this.options.components && this.options.components.length > 0) {
      return this.matchesComponentFilter(item.name);
    }

    // If only --modules is set, exclude components
    if (this.options.modules && this.options.modules.length > 0) {
      return false;
    }

    return true;
  }

  /**
   * Check if a module should be included
   */
  private shouldIncludeModule(item: DiscoveredItem): boolean {
    // If --modules is set, check if this specific module is listed
    if (this.options.modules && this.options.modules.length > 0) {
      return this.matchesModuleFilter(item.name);
    }

    // If --components is set, include modules of those components
    if (this.options.components && this.options.components.length > 0) {
      return this.matchesComponentFilter(item.parentComponent || '');
    }

    return true;
  }

  /**
   * Check if a name matches the component filter
   */
  private matchesComponentFilter(name: string): boolean {
    if (!this.options.components) return false;

    // Support both full package names (@thonnas/api-nest) and short names (api-nest)
    return this.options.components.some(filter => {
      const normalizedFilter = this.normalizeComponentName(filter);
      const normalizedName = this.normalizeComponentName(name);
      return normalizedFilter === normalizedName;
    });
  }

  /**
   * Check if a name matches the module filter
   */
  private matchesModuleFilter(name: string): boolean {
    if (!this.options.modules) return false;

    // Modules are expected in component/module format
    return this.options.modules.some(filter => {
      // Handle both full names and partial matches
      return name.includes(filter) || filter.includes(name);
    });
  }

  /**
   * Normalize component name (remove @scope/ prefix if present)
   */
  private normalizeComponentName(name: string): string {
    // Handle scoped packages like @thonnas/api-nest
    if (name.startsWith('@')) {
      const parts = name.split('/');
      return parts[1] || name;
    }
    return name;
  }
}

