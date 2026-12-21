// @intent Resolve a connection field (host/port/username/password/dbname) for dbt-postgres,
// preferring the real managed connection infra-cdk resolved (its CDK-generated RDS secret, for
// a staging/production "infra.db.relational" strategy) over the local compose-default endpoint.
// This file knows nothing about AWS, CDK, or Secrets Manager -- it only reads a plain field off
// whatever context.managedConnection infra-cdk's generic derivation engine already populated
// (undefined for local/compose envs, where the fallback below applies). Keeps dbt-postgres fully
// decoupled from the infra implementation that happens to be installed.
type DerivationContext = {
  component: string;
  env: string;
  rootDomain: string;
  endpoints?: {
    internal?: {
      default?: { host?: string; port?: number };
    };
  };
  managedConnection?: Record<string, unknown>;
  options?: { field?: string };
};

type DerivationResult = {
  value: string;
};

// @intent host/port with the same fallback-to-compose-default every field below builds on
const resolveHost = (context: DerivationContext): string =>
  String(context.managedConnection?.host ?? context.endpoints?.internal?.default?.host ?? '');
const resolvePort = (context: DerivationContext): string =>
  String(context.managedConnection?.port ?? context.endpoints?.internal?.default?.port ?? '');

export const derive = (context: DerivationContext): DerivationResult => {
  const field = context.options?.field;
  if (!field) {
    throw new Error(
      'derive-managed-connection requires options.field (host|port|username|password|dbname|url|dsn)',
    );
  }

  if (field === 'host') {
    return { value: resolveHost(context) };
  }
  if (field === 'port') {
    return { value: resolvePort(context) };
  }
  if (field === 'url' || field === 'dsn') {
    const dbname = context.managedConnection?.dbname ?? 'thonnas_analytics';
    return { value: `postgres://${resolveHost(context)}:${resolvePort(context)}/${dbname}` };
  }

  // username/password/dbname have no compose-default equivalent -- thonnas-secrets.json's own
  // self-generated export covers the local/compose case; this resolver is only wired for
  // staging/production (see thonnas-infra.json), where the managed connection is authoritative.
  const managedValue = context.managedConnection?.[field];
  return { value: managedValue !== undefined && managedValue !== null ? String(managedValue) : '' };
};

