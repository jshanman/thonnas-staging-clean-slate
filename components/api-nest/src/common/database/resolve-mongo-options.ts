import { ThonnasConfigService } from '../thonnas/config';

const DEFAULT_DOCUMENT_TLS_CA_FILE = '/etc/ssl/certs/rds-global-bundle.pem';

export type ResolvedMongoMikroOptions = {
  clientUrl: string;
  user?: string;
  password?: string;
  authSource: string;
  dbName?: string;
  driverOptions?: Record<string, unknown>;
};

// @intent Treat common truthy env strings as enabled for document TLS
function isTruthy(value: unknown): boolean {
  if (value === true || value === 1) {
    return true;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes';
  }
  return false;
}

// @intent ThonnasConfigService.get() throws when a key is missing and no default is passed,
// and passing `undefined` as the default does NOT suppress that (only a non-undefined default does).
// So every optional lookup here must be guarded with `.has()` first.
function getOptional<T>(config: ThonnasConfigService, key: string): T | undefined {
  return config.has(key) ? config.get<T>(key) : undefined;
}

// @intent Prefer THONNAS_DOCUMENT_* over compose DBT_MONGO_* when DocumentToEcs injects them
export function resolveMongoMikroOptions(
  config: ThonnasConfigService,
): ResolvedMongoMikroOptions {
  const docHost = config.get<string | null | undefined>('database.document.host', null);
  const authSource = config.get<string>('database.authSource', 'admin') ?? 'admin';
  const dbName = getOptional<string>(config, 'database.database');
  const useManagedDocument = Boolean(docHost && String(docHost).trim());

  if (useManagedDocument) {
    const host = String(docHost).trim();
    const portRaw = getOptional<string | number>(config, 'database.document.port');
    const port = portRaw === null || portRaw === undefined || portRaw === ''
      ? 27017
      : Number(portRaw);
    const tlsEnabled = isTruthy(getOptional<string | boolean>(config, 'database.document.tls'));
    const tlsCAFile =
      getOptional<string>(config, 'database.document.tlsCAFile') ||
      DEFAULT_DOCUMENT_TLS_CA_FILE;

    // DocumentDB-compatible DSN: TLS via driverOptions + CA file (not tlsAllowInvalidCertificates).
    // Default stays secondaryPreferred; write-then-reload uses a primary session (see persist-flush-on-primary).
    const clientUrl =
      `mongodb://${host}:${Number.isFinite(port) ? port : 27017}/` +
      '?replicaSet=rs0&readPreference=secondaryPreferred&retryWrites=false';

    const options: ResolvedMongoMikroOptions = {
      clientUrl,
      user: getOptional<string>(config, 'database.document.username')
        ?? getOptional<string>(config, 'database.username'),
      password: getOptional<string>(config, 'database.document.password')
        ?? getOptional<string>(config, 'database.password'),
      authSource,
      dbName,
    };

    if (tlsEnabled) {
      options.driverOptions = {
        tls: true,
        tlsCAFile,
        retryWrites: false,
      };
    }

    return options;
  }

  return {
    clientUrl: getOptional<string>(config, 'database.dsn') ?? 'mongodb://localhost:27017',
    user: getOptional<string>(config, 'database.username'),
    password: getOptional<string>(config, 'database.password'),
    authSource,
    dbName,
  };
}

