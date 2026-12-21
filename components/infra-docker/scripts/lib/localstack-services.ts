// @intent Union package extras into one LocalStack SERVICES string

export const LOCALSTACK_SERVICES_EXTRA_KEY = 'infra.aws.localstack.services';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @intent Walk thonnas-infra.json for infra.aws.localstack.services extras arrays */
export function collectLocalstackServicesFromInfra(infra: unknown): string[] {
  const found: string[] = [];
  walk(infra);
  return found;

  function walk(node: unknown): void {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (!isRecord(node)) return;
    const services = node[LOCALSTACK_SERVICES_EXTRA_KEY];
    if (Array.isArray(services)) {
      for (const item of services) {
        if (typeof item === 'string' && item.trim()) found.push(item.trim());
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === LOCALSTACK_SERVICES_EXTRA_KEY) continue;
      walk(value);
    }
  }
}

/** @intent Unique-sort contributed AWS API names into compose SERVICES value */
export function unionLocalstackServices(lists: Iterable<string>): string {
  const set = new Set<string>();
  for (const item of lists) {
    if (item.trim()) set.add(item.trim());
  }
  return [...set].sort((a, b) => a.localeCompare(b)).join(',');
}

export const LOCALSTACK_S3_BUCKETS_EXTRA_KEY = 'infra.aws.localstack.s3Buckets';

/** @intent Walk thonnas-infra.json for infra.aws.localstack.s3Buckets extras arrays */
export function collectLocalstackS3BucketsFromInfra(infra: unknown): string[] {
  const found: string[] = [];
  walk(infra);
  return found;

  function walk(node: unknown): void {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (!isRecord(node)) return;
    const buckets = node[LOCALSTACK_S3_BUCKETS_EXTRA_KEY];
    if (Array.isArray(buckets)) {
      for (const item of buckets) {
        if (typeof item === 'string' && item.trim()) found.push(item.trim());
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === LOCALSTACK_S3_BUCKETS_EXTRA_KEY) continue;
      walk(value);
    }
  }
}

/** @intent Unique-sort contributed bucket names into one comma list for the init script */
export function unionLocalstackS3Buckets(lists: Iterable<string>): string {
  const set = new Set<string>();
  for (const item of lists) {
    if (item.trim()) set.add(item.trim());
  }
  return [...set].sort((a, b) => a.localeCompare(b)).join(',');
}

// @intent FEAT-001: the vendor-neutral extras infra.aws.emulator.* are unioned with the LocalStack-specific ones
export const EMULATOR_SERVICES_EXTRA_KEY = 'infra.aws.emulator.services';
export const EMULATOR_S3_BUCKETS_EXTRA_KEY = 'infra.aws.emulator.s3Buckets';

/** @intent Walk thonnas-infra.json for string arrays stored under any of the given extras keys */
function collectStringArraysForKeys(infra: unknown, keys: string[]): string[] {
  const found: string[] = [];
  walk(infra);
  return found;

  function walk(node: unknown): void {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (!isRecord(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (keys.includes(key)) {
        if (Array.isArray(value)) {
          for (const item of value) {
            if (typeof item === 'string' && item.trim()) found.push(item.trim());
          }
        }
        continue;
      }
      walk(value);
    }
  }
}

/** @intent Services from both extras families (infra.aws.emulator.services and infra.aws.localstack.services) */
export function collectEmulatorServicesFromInfra(infra: unknown): string[] {
  return collectStringArraysForKeys(infra, [EMULATOR_SERVICES_EXTRA_KEY, LOCALSTACK_SERVICES_EXTRA_KEY]);
}

/** @intent Buckets from both extras families (infra.aws.emulator.s3Buckets and infra.aws.localstack.s3Buckets) */
export function collectEmulatorS3BucketsFromInfra(infra: unknown): string[] {
  return collectStringArraysForKeys(infra, [EMULATOR_S3_BUCKETS_EXTRA_KEY, LOCALSTACK_S3_BUCKETS_EXTRA_KEY]);
}

