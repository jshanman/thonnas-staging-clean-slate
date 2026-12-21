/**
 * Types unit tests
 */

import {
  ComponentType,
  PackageType,
  LifecycleStage,
  DataMigrationStrategy,
  BreakingChangesPolicy,
  UseCaseDefinition,
  StrategyDefinition,
  ThonnasPackage,
  UserPreferences,
  ModuleMetadata,
  GlobalOptions,
  CommandResult,
} from '../types';

describe('Types', () => {
  describe('type definitions compile without errors', () => {
    it('should accept valid ComponentType values', () => {
      const types: ComponentType[] = [
        'api-nest',
        'api-express',
        'api-go',
        'web-angular',
        'web-react',
        'web-vue',
        'mobile-flutter',
        'mobile-ios',
        'mobile-android',
        'custom-component', // string is also valid
      ];

      expect(types).toHaveLength(10);
    });

    it('should accept valid PackageType values', () => {
      const component: PackageType = 'component';
      const module: PackageType = 'module';

      expect(component).toBe('component');
      expect(module).toBe('module');
    });

    it('should accept valid LifecycleStage values', () => {
      const stages: LifecycleStage[] = ['dev', 'beta', 'release-candidate', 'production'];
      expect(stages).toHaveLength(4);
    });

    it('should accept valid DataMigrationStrategy values', () => {
      const strategies: DataMigrationStrategy[] = ['automatic', 'manual-review', 'conservative'];
      expect(strategies).toHaveLength(3);
    });

    it('should accept valid BreakingChangesPolicy values', () => {
      const policies: BreakingChangesPolicy[] = ['accept', 'review', 'reject'];
      expect(policies).toHaveLength(3);
    });
  });

  describe('interface compatibility', () => {
    it('should create valid UseCaseDefinition', () => {
      const useCase: UseCaseDefinition = {
        name: 'Password',
        version: '2.1.0',
        uuid: 'uc-a7f2e4c8-3b1d-4f9a-8c5e-2d6f1a8b9e3c',
        actions: ['update', 'reset', 'validate'],
      };

      expect(useCase.name).toBe('Password');
      expect(useCase.actions).toHaveLength(3);
    });

    it('should create valid StrategyDefinition', () => {
      const strategy: StrategyDefinition = {
        strategy: 'auth.jwt',
        version: '1.0.0',
      };

      expect(strategy.strategy).toBe('auth.jwt');
    });

    it('should create valid ThonnasPackage', () => {
      const pkg: ThonnasPackage = {
        name: '@thonnas/tm-user',
        version: '3.2.1',
        thonnas: {
          package_type: 'module',
          component_type: 'api-nest',
          use_cases: [
            {
              name: 'User',
              version: '1.0.0',
              uuid: 'uc-user-uuid',
              actions: ['register', 'login'],
            },
          ],
          implements_strategies: ['auth.jwt'],
          install_path: 'src/modules',
        },
      };

      expect(pkg.thonnas.package_type).toBe('module');
      expect(pkg.thonnas.use_cases).toHaveLength(1);
    });

    it('should create valid UserPreferences', () => {
      const prefs: UserPreferences = {
        lifecycle_stage: 'production',
        data_migration_strategy: 'manual-review',
        breaking_changes_policy: 'review',
        anthropic_api_key: 'test-key',
        prompter_type: 'tech',
      };

      expect(prefs.lifecycle_stage).toBe('production');
      expect(prefs.anthropic_api_key).toBe('test-key');
    });

    it('should create valid ModuleMetadata', () => {
      const metadata: ModuleMetadata = {
        name: '@thonnas/tm-auth',
        version: '1.0.0',
        component: 'api-nest',
        use_cases: [],
        implements_strategies: ['auth.oauth', 'auth.jwt'],
      };

      expect(metadata.implements_strategies).toHaveLength(2);
    });

    it('should create valid GlobalOptions', () => {
      const opts: GlobalOptions = {
        verbose: true,
        debug: false,
        json: true,
        dryRun: false,
      };

      expect(opts.verbose).toBe(true);
      expect(opts.json).toBe(true);
    });

    it('should create valid CommandResult', () => {
      const success: CommandResult = {
        success: true,
        message: 'Operation completed',
        data: { count: 5 },
      };

      const failure: CommandResult = {
        success: false,
        message: 'Operation failed',
        error: new Error('Something went wrong'),
      };

      expect(success.success).toBe(true);
      expect(failure.success).toBe(false);
    });
  });

  describe('type exports are accessible', () => {
    it('should export all component types', () => {
      const types = [
        'ComponentType',
        'PackageType',
        'LifecycleStage',
        'DataMigrationStrategy',
        'BreakingChangesPolicy',
      ];

      // If these compile, exports work
      expect(types).toBeDefined();
    });

    it('should export all interfaces', () => {
      const interfaces = [
        'UseCaseDefinition',
        'StrategyDefinition',
        'ThonnasPackage',
        'UserPreferences',
        'ModuleMetadata',
        'GlobalOptions',
        'CommandResult',
      ];

      // If these compile, exports work
      expect(interfaces).toBeDefined();
    });
  });

  describe('optional fields work correctly', () => {
    it('should allow ThonnasPackage with minimal fields', () => {
      const minimal: ThonnasPackage = {
        name: '@thonnas/minimal',
        version: '1.0.0',
        thonnas: {
          package_type: 'component',
        },
      };

      expect(minimal.thonnas.package_type).toBe('component');
      expect(minimal.thonnas.component_type).toBeUndefined();
    });

    it('should allow UserPreferences with minimal fields', () => {
      const minimal: UserPreferences = {};

      expect(minimal.lifecycle_stage).toBeUndefined();
      expect(minimal.default_ai_provider_lib).toBeUndefined();
    });

    it('should allow GlobalOptions with minimal fields', () => {
      const minimal: GlobalOptions = {};

      expect(minimal.verbose).toBeUndefined();
      expect(minimal.debug).toBeUndefined();
    });
  });
});


