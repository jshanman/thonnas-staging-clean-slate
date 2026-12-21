// @intent Resolve a connection field (host/port/username/password/dbname) for dbt-mongo,
// preferring the real managed connection infra-cdk resolved (its CDK-generated DocumentDB
// secret, for a staging/production "infra.db.document" strategy) over the local compose-default
// endpoint. This file knows nothing about AWS, CDK, or Secrets Manager -- it only reads a plain
// field off whatever context.managedConnection infra-cdk's generic derivation engine already
// populated (undefined for local/compose envs, where the fallback below applies). Keeps
// dbt-mongo fully decoupled from the infra implementation that happens to be installed. Same
// pattern as dbt-postgres's own scripts/derive-managed-connection.ts (FEAT-013 Phase 3.6).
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
    // @intent DocumentDB has no single "default database" the way RDS Postgres does (Mongo
    // databases are created on demand) -- fall back to the same compose-default database name
    // dbt-mongo's own thonnas-config.json already declares, same role as dbt-postgres's
    // 'thonnas_analytics' dbname fallback.
    const dbname = context.managedConnection?.dbname ?? 'thonnas';
    return { value: `mongodb://${resolveHost(context)}:${resolvePort(context)}/${dbname}` };
  }

  // username/password/dbname have no compose-default equivalent -- dbt-mongo's own
  // self-generated export (thonnas-secrets.json) covers the local/compose case; this resolver
  // is only wired for staging/production (see thonnas-infra.json), where the managed connection
  // is authoritative.
  if (field === 'dbname') {
    const managedValue = context.managedConnection?.dbname;
    return { value: managedValue !== undefined && managedValue !== null ? String(managedValue) : 'thonnas' };
  }
  const managedValue = context.managedConnection?.[field];
  return { value: managedValue !== undefined && managedValue !== null ? String(managedValue) : '' };
};

