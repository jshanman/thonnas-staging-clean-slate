/**
 * Package Parser Tests
 */

import { PackageParser, PackageParseError } from '../package-parser';
import { ThonnasPackage } from '../types';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';

describe('PackageParser', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `thonnas-parser-test-${Date.now()}`);
    await fs.ensureDir(tempDir);
  });

  afterEach(async () => {
    if (await fs.pathExists(tempDir)) {
      await fs.remove(tempDir);
    }
  });

  describe('Parsing Valid Packages', () => {
    it('should parse a valid component package', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/web-angular',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);

      expect(parsed.name).toBe('@thonnas/web-angular');
      expect(parsed.version).toBe('1.0.0');
      expect(parsed.thonnas.package_type).toBe('component');
    });

    it('should parse a valid module package', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/tm-user',
        version: '3.2.1',
        thonnas: {
          package_type: 'module',
          component_type: 'api-nest',
          use_cases: [
            {
              name: 'Password',
              version: '2.1.0',
              uuid: 'uc-a7f2e4c8-3b1d-4f9a-8c5e-2d6f1a8b9e3c',
              actions: ['update', 'reset', 'validate'],
            },
          ],
          implements_strategies: ['auth.jwt', 'auth.rbac'],
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);

      expect(parsed.name).toBe('@thonnas/tm-user');
      expect(parsed.version).toBe('3.2.1');
      expect(parsed.thonnas.package_type).toBe('module');
      expect(parsed.thonnas.use_cases).toHaveLength(1);
      expect(parsed.thonnas.use_cases![0].name).toBe('Password');
      expect(parsed.thonnas.implements_strategies).toEqual(['auth.jwt', 'auth.rbac']);
    });

    it('should parse a valid lib package with exported asset metadata', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/sdk-thonnas',
        version: '1.2.3',
        thonnas: {
          package_type: 'lib',
          key: 'sdk-thonnas',
          lib_type: 'sdk',
          exported_assets: {
            rulesync: ['.rulesync/rules/sdk.md'],
            templates: ['templates/service'],
            docs: ['docs/sdk.md'],
          },
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);

      expect(parsed.name).toBe('@thonnas/sdk-thonnas');
      expect(parsed.thonnas.package_type).toBe('lib');
      expect(parsed.thonnas.key).toBe('sdk-thonnas');
      expect(parsed.thonnas.lib_type).toBe('sdk');
      expect(parsed.thonnas.exported_assets?.rulesync).toEqual(['.rulesync/rules/sdk.md']);
    });

    it('should parse package with dependencies-one-of', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/tm-user',
        version: '1.0.0',
        'dependencies-one-of': {
          storage: ['@thonnas/storage-postgres', '@thonnas/storage-mongodb'],
        },
        thonnas: {
          package_type: 'module',
          component_type: 'api-nest',
          use_cases: [
            {
              name: 'User',
              version: '1.0.0',
              uuid: 'uc-1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d',
              actions: ['register', 'login'],
            },
          ],
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);

      expect(parsed['dependencies-one-of']).toBeDefined();
      expect(parsed['dependencies-one-of']!.storage).toEqual([
        '@thonnas/storage-postgres',
        '@thonnas/storage-mongodb',
      ]);
    });

    it('should preserve extra npm fields', async () => {
      const packageJson: any = {
        name: '@thonnas/test',
        version: '1.0.0',
        description: 'Test package',
        keywords: ['test', 'thonnas'],
        author: 'Thonnas Team',
        license: 'MIT',
        repository: 'https://github.com/thonnas/test',
        thonnas: {
          package_type: 'component',
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);

      // Cast to any to access extra npm fields
      const parsedAny = parsed as any;
      expect(parsedAny.description).toBe('Test package');
      expect(parsedAny.keywords).toEqual(['test', 'thonnas']);
      expect(parsedAny.author).toBe('Thonnas Team');
      expect(parsedAny.license).toBe('MIT');
      expect(parsedAny.repository).toBe('https://github.com/thonnas/test');
    });
  });

  describe('Schema Validation', () => {
    it('should fail if name is missing', async () => {
      const packageJson: any = {
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
        PackageParseError
      );
    });

    it('should fail if version is missing', async () => {
      const packageJson: any = {
        name: '@thonnas/test',
        thonnas: {
          package_type: 'component',
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
        PackageParseError
      );
    });

    it('should fail if thonnas section is missing', async () => {
      const packageJson: any = {
        name: '@thonnas/test',
        version: '1.0.0',
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
        PackageParseError
      );
    });

    it('should fail if package_type is missing', async () => {
      const packageJson: any = {
        name: '@thonnas/test',
        version: '1.0.0',
        thonnas: {},
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
        PackageParseError
      );
    });

    it('should fail if package_type is invalid', async () => {
      const packageJson: any = {
        name: '@thonnas/test',
        version: '1.0.0',
        thonnas: {
          package_type: 'invalid',
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
        PackageParseError
      );
    });
  });

  describe('Validation Rules', () => {
    it('should accept module package without use_cases (optional field)', async () => {
      const packageJson: any = {
        name: '@thonnas/tm-user',
        version: '1.0.0',
        thonnas: {
          package_type: 'module',
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);
      expect(parsed.thonnas.package_type).toBe('module');
      expect(parsed.thonnas.use_cases).toBeUndefined();
    });

    it('should fail if version format is invalid', async () => {
      const packageJson: any = {
        name: '@thonnas/test',
        version: 'invalid-version',
        thonnas: {
          package_type: 'component',
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
        /Invalid version format/
      );
    });

    it('should accept valid semver formats', async () => {
      const versions = ['1.0.0', '2.1.3', '1.0.0-beta', '1.0.0-beta.1', '1.0.0+build.123'];

      for (const version of versions) {
        const packageJson: ThonnasPackage = {
          name: '@thonnas/test',
          version,
          thonnas: {
            package_type: 'component',
          },
        };

        const filePath = path.join(tempDir, `thonnas-package-${version}.json`);
        await fs.writeJSON(filePath, packageJson);

        const parsed = await PackageParser.parseThonnasPackage(filePath);
        expect(parsed.version).toBe(version);
      }
    });

    it('should require infra provider commands when infra.cdk is declared', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/infra-test',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          implements_strategies: ['infra.cdk'],
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(/infra\.\* strategies must declare thonnas\.infra_provider/i);
    });

    it('should accept infra provider command prefixes for infra.cdk', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/infra-test',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          implements_strategies: ['infra.cdk'],
          infra_provider: {
            plan: 'npm run infra:plan --',
            apply: 'npm run infra:apply --',
            destroy: 'npm run infra:destroy --',
          },
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);
      expect(parsed.thonnas.infra_provider?.plan).toBe('npm run infra:plan --');
    });

    it.each([
      'infra.db.relational',
      'infra.api.storage-temp-url',
      'infra.iac.cdk',
      'infra.container.compose-host',
      'infra.containers.docker-compose',
    ])(
      'should not require infra_provider for %s',
      async (strategy) => {
        const packageJson: ThonnasPackage = {
          name: '@thonnas/infra-test',
          version: '1.0.0',
          thonnas: {
            package_type: 'component',
            implements_strategies: [strategy],
          },
        };

        const filePath = path.join(tempDir, `thonnas-package-${strategy.replace(/\./g, '-')}.json`);
        await fs.writeJSON(filePath, packageJson);

        const parsed = await PackageParser.parseThonnasPackage(filePath);
        expect(parsed.thonnas.implements_strategies).toEqual([strategy]);
        expect(parsed.thonnas.infra_provider).toBeUndefined();
      },
    );

    it('should accept optional secrets_provider contribution', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/infra-test',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          secrets_provider: {
            id: 'file-only',
            module: 'scripts/config/stub.provider.js',
            export: 'createSecretsProvider',
            priority: 50,
          },
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package-secrets.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);
      const contrib = parsed.thonnas.secrets_provider;
      expect(Array.isArray(contrib) ? contrib[0].id : contrib?.id).toBe('file-only');
    });

    it('should accept an array of secrets_provider contributions', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/infra-test',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          secrets_provider: [
            {
              id: 'managed-connection',
              module: 'scripts/config/managed-connection.provider.js',
              export: 'createManagedConnectionSecretsProvider',
              priority: 150,
            },
            {
              id: 'file-only',
              module: 'scripts/config/stub.provider.js',
              export: 'createSecretsProvider',
              priority: 50,
            },
          ],
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package-secrets-array.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);
      const contrib = parsed.thonnas.secrets_provider;
      expect(Array.isArray(contrib) ? contrib.length : 0).toBe(2);
    });

    it('should accept optional identityAssume on infra_provider', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/infra-test',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          implements_strategies: ['infra.iac.cdk'],
          infra_provider: {
            plan: 'npm run infra:plan --',
            apply: 'npm run infra:apply --',
            destroy: 'npm run infra:destroy --',
            identityAssume: 'npm run infra:identity-assume --',
          },
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);
      expect(parsed.thonnas.infra_provider?.identityAssume).toBe('npm run infra:identity-assume --');
    });

    it('should accept optional release on infra_provider', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/infra-test',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          implements_strategies: ['infra.iac.cdk'],
          infra_provider: {
            plan: 'npm run infra:plan --',
            apply: 'npm run infra:apply --',
            destroy: 'npm run infra:destroy --',
            release: 'npm run infra:release --',
          },
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package-release.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);
      expect(parsed.thonnas.infra_provider?.release).toBe('npm run infra:release --');
    });

    it('should fail if package name format is invalid', async () => {
      const invalidNames = ['thonnas-test', 'test', '@thonnas', '@thonnas/'];

      for (const name of invalidNames) {
        const packageJson: any = {
          name,
          version: '1.0.0',
          thonnas: {
            package_type: 'component',
          },
        };

        const filePath = path.join(tempDir, `thonnas-package-${Date.now()}.json`);
        await fs.writeJSON(filePath, packageJson);

        await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
          /Invalid package name/
        );
      }
    });

    it('should fail if use case UUID format is invalid', async () => {
      const packageJson: any = {
        name: '@thonnas/tm-user',
        version: '1.0.0',
        thonnas: {
          package_type: 'module',
          use_cases: [
            {
              name: 'User',
              version: '1.0.0',
              uuid: 'invalid-uuid',
              actions: ['login'],
            },
          ],
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
        /Invalid UUID/
      );
    });
  });

  describe('Error Handling', () => {
    it('should fail if file does not exist', async () => {
      const filePath = path.join(tempDir, 'nonexistent.json');

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
        /not found/
      );
    });

    it('should fail if JSON is invalid', async () => {
      const filePath = path.join(tempDir, 'invalid.json');
      await fs.writeFile(filePath, '{ invalid json }');

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
        /Failed to parse JSON/
      );
    });
  });

  describe('Synchronous Methods', () => {
    it('should parse package synchronously', () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/test',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      fs.writeJSONSync(filePath, packageJson);

      const parsed = PackageParser.parseThonnasPackageSync(filePath);

      expect(parsed.name).toBe('@thonnas/test');
      expect(parsed.version).toBe('1.0.0');
    });
  });

  describe('Find Package JSON', () => {
    it('should find thonnas-package.json in directory', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/test',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
        },
      };

      await fs.writeJSON(path.join(tempDir, 'thonnas-package.json'), packageJson);

      const found = await PackageParser.findPackageJson(tempDir);

      expect(found).toBe(path.join(tempDir, 'thonnas-package.json'));
    });

    it('should return null if thonnas-package.json not found', async () => {
      const found = await PackageParser.findPackageJson(tempDir);

      expect(found).toBeNull();
    });

    it('should find thonnas-package.json synchronously', () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/test',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
        },
      };

      fs.writeJSONSync(path.join(tempDir, 'thonnas-package.json'), packageJson);

      const found = PackageParser.findPackageJsonSync(tempDir);

      expect(found).toBe(path.join(tempDir, 'thonnas-package.json'));
    });
  });

  describe('requires_strategies', () => {
    it('should accept shorthand strings and normalize purpose to the strategy name', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/api-nest',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          requires_strategies: ['database.transactional.document'],
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);

      expect(parsed.thonnas.requires_strategies).toEqual(['database.transactional.document']);
    });

    it('should accept the explicit {purpose, strategy} object form', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/api-nest',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          requires_strategies: [
            { purpose: 'ORDERS_PRIMARY_DOCUMENT_DB', strategy: 'database.transactional.document' },
            { purpose: 'ORDERS_ARCHIVE_DOCUMENT_DB', strategy: 'database.transactional.document' },
          ],
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      const parsed = await PackageParser.parseThonnasPackage(filePath);

      expect(parsed.thonnas.requires_strategies).toHaveLength(2);
    });

    it('should reject a repeated strategy without distinct purposes (shorthand)', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/api-nest',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          requires_strategies: ['database.transactional.document', 'database.transactional.document'],
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
        /requires_strategies has strategy .* more than once/i,
      );
    });

    it('should reject a repeated strategy with two object entries sharing the same purpose', async () => {
      const packageJson: ThonnasPackage = {
        name: '@thonnas/api-nest',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
          requires_strategies: [
            { purpose: 'ORDERS_DB', strategy: 'database.transactional.document' },
            { purpose: 'ORDERS_DB', strategy: 'database.transactional.document' },
          ],
        },
      };

      const filePath = path.join(tempDir, 'thonnas-package.json');
      await fs.writeJSON(filePath, packageJson);

      await expect(PackageParser.parseThonnasPackage(filePath)).rejects.toThrow(
        /requires_strategies has strategy .* more than once/i,
      );
    });
  });
});


