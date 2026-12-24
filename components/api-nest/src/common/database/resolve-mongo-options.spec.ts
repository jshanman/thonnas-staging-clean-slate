import { resolveMongoMikroOptions } from './resolve-mongo-options';
import { ThonnasConfigService } from '../thonnas/config';

function mockConfig(values: Record<string, unknown>): ThonnasConfigService {
  return {
    has: (key: string) => key in values && values[key] !== undefined,
    get: <T>(key: string, defaultValue?: T) =>
      (Object.prototype.hasOwnProperty.call(values, key)
        ? values[key]
        : defaultValue) as T,
  } as ThonnasConfigService;
}

describe('resolveMongoMikroOptions', () => {
  it('uses compose DBT_MONGO-mapped database.* when THONNAS_DOCUMENT_HOST is absent', () => {
    const options = resolveMongoMikroOptions(
      mockConfig({
        'database.dsn': 'mongodb://dbt-mongo:27017/',
        'database.username': 'local-user',
        'database.password': 'local-pass',
        'database.authSource': 'admin',
        'database.database': 'thonnas',
      }),
    );

    expect(options).toEqual({
      clientUrl: 'mongodb://dbt-mongo:27017/',
      user: 'local-user',
      password: 'local-pass',
      authSource: 'admin',
      dbName: 'thonnas',
    });
    expect(options.driverOptions).toBeUndefined();
  });

  it('prefers THONNAS_DOCUMENT_* host/user/password over compose values', () => {
    const options = resolveMongoMikroOptions(
      mockConfig({
        'database.dsn': 'mongodb://dbt-mongo:27017/',
        'database.username': 'compose-user',
        'database.password': 'compose-pass',
        'database.authSource': 'admin',
        'database.database': 'thonnas',
        'database.document.host': 'docdb.cluster.example',
        'database.document.port': '27017',
        'database.document.username': 'thonnas',
        'database.document.password': 'managed-secret',
        'database.document.tls': 'true',
      }),
    );

    expect(options.clientUrl).toBe(
      'mongodb://docdb.cluster.example:27017/?replicaSet=rs0&readPreference=secondaryPreferred&retryWrites=false',
    );
    expect(options.user).toBe('thonnas');
    expect(options.password).toBe('managed-secret');
    expect(options.driverOptions).toEqual({
      tls: true,
      tlsCAFile: '/etc/ssl/certs/rds-global-bundle.pem',
      retryWrites: false,
    });
    expect(JSON.stringify(options)).not.toMatch(/tlsAllowInvalid/i);
  });

  it('honors custom tlsCAFile when document TLS is enabled', () => {
    const options = resolveMongoMikroOptions(
      mockConfig({
        'database.document.host': 'docdb.example',
        'database.document.tls': true,
        'database.document.tlsCAFile': '/tmp/custom-ca.pem',
        'database.authSource': 'admin',
      }),
    );

    expect(options.driverOptions?.tlsCAFile).toBe('/tmp/custom-ca.pem');
  });
});

