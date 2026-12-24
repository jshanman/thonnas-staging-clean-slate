/**
 * Discovery Service
 * 
 * Discovers components and modules for doctor checks.
 * Uses the shared CLI discovery utilities from src/lib/discovery.ts.
 */

import { Logger } from '../../lib/logger';
import {
  discoverComponents as sharedDiscoverComponents,
  discoverModules as sharedDiscoverModules,
  componentToItem,
  moduleToItem,
  DiscoveredItem,
} from '../../lib/discovery';

// Re-export DiscoveredItem for convenience
export type { DiscoveredItem } from '../../lib/discovery';

/**
 * Discovery Service - Finds components and modules in the project
 * 
 * Wraps the shared discovery utilities from src/lib/discovery.ts.
 */
export class DiscoveryService {
  constructor(private readonly projectRoot: string) {}

  /**
   * Discover all components and modules in the project
   */
  async discoverAll(): Promise<DiscoveredItem[]> {
    const items: DiscoveredItem[] = [];

    // Use shared discovery utilities
    const components = await sharedDiscoverComponents(this.projectRoot, {
      filterByPackageType: false, // Doctor needs all components, even without package_type
    });

    // Convert to DiscoveredItem format and collect
    for (const component of components) {
      // Only include components (filter by package_type here for doctor's needs)
      if (component.package.thonnas.package_type === 'component') {
        items.push(componentToItem(component));

        // Discover modules within this component
        const modules = await sharedDiscoverModules(component);
        for (const module of modules) {
          items.push(moduleToItem(module));
        }
      }
    }

    Logger.debug(`Discovered ${items.length} components/modules`);
    return items;
  }
}

