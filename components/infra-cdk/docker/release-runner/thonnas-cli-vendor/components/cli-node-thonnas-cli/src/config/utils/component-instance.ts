// @intent Helper utilities for generating stable identifiers for component instances (key + alias)

export const buildComponentInstanceKey = (componentKey: string, componentAlias?: string): string => {
  if (!componentAlias) {
    return componentKey;
  }
  return `${componentKey}::${componentAlias}`;
};

export const getComponentFileBasename = (componentKey: string, componentAlias?: string): string => {
  if (componentAlias && componentAlias.trim().length > 0) {
    return componentAlias;
  }
  return componentKey;
};

/**
 * Stable identifier for a module's own strategy participation, distinct from its parent
 * component's instance key -- e.g. "api-nest::module:orders", or "api-nest::orders::module:orders"
 * when the parent is itself aliased. The "::module:" separator can never collide with a real
 * component alias (aliases are validated as plain identifiers, never containing "::"), so this is
 * unambiguous to parse back apart if ever needed.
 */
export const buildModuleInstanceKey = (parentInstanceKey: string, moduleKey: string): string => {
  return `${parentInstanceKey}::module:${moduleKey}`;
};

/**
 * Stable identifier for a lib's own strategy participation -- "lib:sdk-thonnas". Libs are
 * project-scoped singletons (installed once under .thonnas/libs/<key>, no aliasing), so unlike
 * modules there's no parent instance to nest under. Matches the "lib:<key>" convention already
 * used elsewhere in this codebase (build-orchestrator.ts, install-time "Setup lib:<key>" logging).
 */
export const buildLibInstanceKey = (libKey: string): string => {
  return `lib:${libKey}`;
};


