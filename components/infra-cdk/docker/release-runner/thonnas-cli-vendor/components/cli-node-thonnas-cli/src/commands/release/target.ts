import { parseStrategyFilter } from '../../lib/infra-bootstrap';

// @intent Parse optional package filters; never infer from cwd

export type ReleaseTargetKind = 'component' | 'lib' | 'module';

export interface ReleaseTarget {
  kind: ReleaseTargetKind;
  key: string;
}

export const RELEASE_TARGET_ERROR =
  'thonnas release accepts only one of --target-component, --lib, or --module. --component selects the infra provider. Omit both to release every package the selected provider(s) contribute. Working directory is not used as the package identity.';

// @intent Allow zero package filters; reject mixing --target-component/--lib/--module
export function parseReleaseTargets(flags: {
  targetComponent?: string | string[];
  lib?: string;
  module?: string;
}): ReleaseTarget[] {
  const keys = parseStrategyFilter(flags.targetComponent);
  const hasPkg = Boolean(keys?.length);
  const hasLib = Boolean(flags.lib);
  const hasMod = Boolean(flags.module);
  const kinds = [hasPkg, hasLib, hasMod].filter(Boolean).length;
  if (kinds > 1) {
    throw new Error(RELEASE_TARGET_ERROR);
  }
  if (kinds === 0) {
    return [];
  }
  if (hasPkg) {
    return keys!.map((key) => ({ kind: 'component' as const, key }));
  }
  if (hasLib) {
    return [{ kind: 'lib', key: flags.lib! }];
  }
  return [{ kind: 'module', key: flags.module! }];
}

export function parseReleaseTarget(flags: {
  targetComponent?: string | string[];
  lib?: string;
  module?: string;
}): ReleaseTarget {
  const targets = parseReleaseTargets(flags);
  if (targets.length !== 1) {
    throw new Error(RELEASE_TARGET_ERROR);
  }
  return targets[0];
}

