import { describe, expect, it, beforeAll, afterAll } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GeneratorRegistry } from '../generator-registry';

describe('GeneratorRegistry', () => {
  describe('randomString generator', () => {
    it('generates deterministic values per cache key', () => {
      const registry = new GeneratorRegistry();
      const first = registry.generate({ type: 'randomString', length: 16 }, 'env:comp:secret');
      const second = registry.generate({ type: 'randomString', length: 16 }, 'env:comp:secret');
      expect(first).toBe(second);
      expect(first).toHaveLength(16);
    });

    it('generates different values for different cache keys', () => {
      const registry = new GeneratorRegistry();
      const first = registry.generate({ type: 'randomString', length: 16 }, 'env:comp:secret1');
      const second = registry.generate({ type: 'randomString', length: 16 }, 'env:comp:secret2');
      expect(first).not.toBe(second);
    });

    it('respects length parameter', () => {
      const registry = new GeneratorRegistry();
      const short = registry.generate({ type: 'randomString', length: 8 }, 'key1');
      const long = registry.generate({ type: 'randomString', length: 64 }, 'key2');
      expect(short).toHaveLength(8);
      expect(long).toHaveLength(64);
    });

    it('generates alphanumeric characters only', () => {
      const registry = new GeneratorRegistry();
      const value = registry.generate({ type: 'randomString', length: 100 }, 'key');
      expect(value).toMatch(/^[a-zA-Z0-9]+$/);
    });
  });

  describe('uuid generator', () => {
    it('generates valid UUIDs', () => {
      const registry = new GeneratorRegistry();
      const value = registry.generate({ type: 'uuid' }, 'env:comp:uuid');
      expect(value).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
    });

    it('caches UUIDs per cache key', () => {
      const registry = new GeneratorRegistry();
      const first = registry.generate({ type: 'uuid' }, 'env:comp:uuid');
      const second = registry.generate({ type: 'uuid' }, 'env:comp:uuid');
      expect(first).toBe(second);
    });
  });

  describe('script generator', () => {
    let tmpDir: string;
    let scriptPath: string;
    let argsScriptPath: string;

    beforeAll(async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'generator-script-test-'));
      
      // Create a simple generator script
      scriptPath = path.join(tmpDir, 'generate-test');
      await fs.writeFile(
        scriptPath,
        `#!/usr/bin/env node
const env = process.env.THONNAS_ENV || 'unknown';
const exportName = process.env.THONNAS_EXPORT_NAME || 'unknown';
process.stdout.write(\`test-\${env}-\${exportName}\`);
`,
        'utf-8',
      );

      // Create a script that reads and uses args
      argsScriptPath = path.join(tmpDir, 'generate-with-args');
      await fs.writeFile(
        argsScriptPath,
        `#!/usr/bin/env node
const args = JSON.parse(process.env.THONNAS_GENERATOR_ARGS || '{}');
const prefix = args.prefix || 'default';
const suffix = args.suffix || '';
const path = args.path || 'none';
process.stdout.write(\`\${prefix}-value-\${path}\${suffix}\`);
`,
        'utf-8',
      );
    });

    afterAll(async () => {
      if (tmpDir) {
        await fs.rm(tmpDir, { recursive: true, force: true });
      }
    });

    it('executes script and returns output', () => {
      const registry = new GeneratorRegistry();
      const value = registry.generate(
        { type: 'script', script: 'generate-test' },
        'env:comp:test',
        { componentDir: tmpDir, env: 'development', exportName: 'MY_KEY' },
      );
      expect(value).toBe('test-development-MY_KEY');
    });

    it('caches script output per cache key', () => {
      const registry = new GeneratorRegistry();
      const first = registry.generate(
        { type: 'script', script: 'generate-test' },
        'env:comp:cached',
        { componentDir: tmpDir, env: 'production', exportName: 'CACHED_KEY' },
      );
      const second = registry.generate(
        { type: 'script', script: 'generate-test' },
        'env:comp:cached',
        { componentDir: tmpDir, env: 'different', exportName: 'DIFFERENT' },
      );
      // Should return cached value, ignoring different context
      expect(first).toBe(second);
      expect(first).toBe('test-production-CACHED_KEY');
    });

    it('passes args to script via THONNAS_GENERATOR_ARGS', () => {
      const registry = new GeneratorRegistry();
      const value = registry.generate(
        {
          type: 'script',
          script: 'generate-with-args',
          args: { prefix: 'custom', path: 'some.nested.key' },
        },
        'env:comp:args-test',
        { componentDir: tmpDir, env: 'development', exportName: 'TEST_KEY' },
      );
      expect(value).toBe('custom-value-some.nested.key');
    });

    it('passes empty object when args not provided', () => {
      const registry = new GeneratorRegistry();
      const value = registry.generate(
        { type: 'script', script: 'generate-with-args' },
        'env:comp:no-args-test',
        { componentDir: tmpDir, env: 'development', exportName: 'TEST_KEY' },
      );
      // Should use defaults from the script since args is empty
      expect(value).toBe('default-value-none');
    });

    it('handles complex args with nested objects', () => {
      const registry = new GeneratorRegistry();
      // Create inline test - the args script will just use prefix
      const value = registry.generate(
        {
          type: 'script',
          script: 'generate-with-args',
          args: {
            prefix: 'complex',
            path: 'deep.nested.path',
            suffix: '-end',
            nested: { key: 'value' }, // Script ignores this, but it should still be passed
          },
        },
        'env:comp:complex-args',
        { componentDir: tmpDir, env: 'production', exportName: 'COMPLEX' },
      );
      expect(value).toBe('complex-value-deep.nested.path-end');
    });

    it('throws error when script path is missing', () => {
      const registry = new GeneratorRegistry();
      expect(() =>
        registry.generate(
          { type: 'script' },
          'env:comp:test',
          { componentDir: tmpDir },
        ),
      ).toThrow('Generator type "script" requires a "script" path.');
    });

    it('throws error when componentDir is missing', () => {
      const registry = new GeneratorRegistry();
      expect(() =>
        registry.generate(
          { type: 'script', script: 'generate-test' },
          'env:comp:test',
          { env: 'development' },
        ),
      ).toThrow('Generator type "script" requires componentDir in context.');
    });

    it('throws error when script does not exist', () => {
      const registry = new GeneratorRegistry();
      expect(() =>
        registry.generate(
          { type: 'script', script: 'nonexistent' },
          'env:comp:test',
          { componentDir: tmpDir, env: 'development' },
        ),
      ).toThrow(/Generator script "nonexistent" failed/);
    });

    describe('environment variable passing', () => {
      beforeAll(async () => {
        // Create a script that reads all relevant environment variables
        const envScriptPath = path.join(tmpDir, 'generate-env-test');
        await fs.writeFile(
          envScriptPath,
          `#!/usr/bin/env node
        const env = process.env.THONNAS_ENV || '';
        const exportName = process.env.THONNAS_EXPORT_NAME || '';
        const projectRoot = process.env.THONNAS_PROJECT_ROOT || '';
        const rootDomain = process.env.THONNAS_ROOT_DOMAIN || '';
        const gitTag = process.env.THONNAS_GIT_TAG || '';
        const deploySlug = process.env.THONNAS_DEPLOY_SLUG || '';
        const componentDir = process.env.THONNAS_COMPONENT_DIR || '';
        const result = {
          env,
          exportName,
          projectRoot,
          rootDomain,
          gitTag,
          deploySlug,
          componentDir,
        };
process.stdout.write(JSON.stringify(result));
`,
          'utf-8',
        );
      });

      it('passes THONNAS_PROJECT_ROOT when provided in context', () => {
        const registry = new GeneratorRegistry();
        const projectRoot = '/test/project/root';
        const value = registry.generate(
          { type: 'script', script: 'generate-env-test' },
          'env:comp:env-test',
          {
            componentDir: tmpDir,
            env: 'beta',
            exportName: 'TEST_KEY',
            projectRoot,
          },
        );
        const parsed = JSON.parse(value);
        expect(parsed.projectRoot).toBe(projectRoot);
        expect(parsed.env).toBe('beta');
        expect(parsed.exportName).toBe('TEST_KEY');
      });

      it('passes THONNAS_ROOT_DOMAIN when provided in context', () => {
        const registry = new GeneratorRegistry();
        const rootDomain = 'example.com';
        const value = registry.generate(
          { type: 'script', script: 'generate-env-test' },
          'env:comp:root-domain-test',
          {
            componentDir: tmpDir,
            env: 'production',
            exportName: 'API_HOST',
            rootDomain,
          },
        );
        const parsed = JSON.parse(value);
        expect(parsed.rootDomain).toBe(rootDomain);
      });

      it('passes THONNAS_GIT_TAG when provided in context', () => {
        const registry = new GeneratorRegistry();
        const gitTag = 'v1.2.3';
        const value = registry.generate(
          { type: 'script', script: 'generate-env-test' },
          'env:comp:git-tag-test',
          {
            componentDir: tmpDir,
            env: 'beta',
            exportName: 'VERSION',
            infraGitTag: gitTag,
          },
        );
        const parsed = JSON.parse(value);
        expect(parsed.gitTag).toBe(gitTag);
      });

      it('passes THONNAS_GIT_TAG from process.env when not in context', () => {
        const originalEnv = process.env.THONNAS_GIT_TAG;
        try {
          process.env.THONNAS_GIT_TAG = 'v2.0.0';
          const registry = new GeneratorRegistry();
          const value = registry.generate(
            { type: 'script', script: 'generate-env-test' },
            'env:comp:env-git-tag-test',
            {
              componentDir: tmpDir,
              env: 'development',
              exportName: 'TAG',
              // infraGitTag not provided in context
            },
          );
          const parsed = JSON.parse(value);
          expect(parsed.gitTag).toBe('v2.0.0');
        } finally {
          if (originalEnv !== undefined) {
            process.env.THONNAS_GIT_TAG = originalEnv;
          } else {
            delete process.env.THONNAS_GIT_TAG;
          }
        }
      });

      it('prefers context.infraGitTag over process.env.THONNAS_GIT_TAG', () => {
        const originalEnv = process.env.THONNAS_GIT_TAG;
        try {
          process.env.THONNAS_GIT_TAG = 'v2.0.0';
          const registry = new GeneratorRegistry();
          const value = registry.generate(
            { type: 'script', script: 'generate-env-test' },
            'env:comp:prefer-context-test',
            {
              componentDir: tmpDir,
              env: 'beta',
              exportName: 'TAG',
              infraGitTag: 'v1.0.0', // Context value should take precedence
            },
          );
          const parsed = JSON.parse(value);
          expect(parsed.gitTag).toBe('v1.0.0');
        } finally {
          if (originalEnv !== undefined) {
            process.env.THONNAS_GIT_TAG = originalEnv;
          } else {
            delete process.env.THONNAS_GIT_TAG;
          }
        }
      });

      it('passes THONNAS_DEPLOY_SLUG when provided in context', () => {
        const registry = new GeneratorRegistry();
        const slug = 'my-beta-ns';
        const value = registry.generate(
          { type: 'script', script: 'generate-env-test' },
          'env:comp:deploy-slug-test',
          {
            componentDir: tmpDir,
            env: 'beta',
            exportName: 'X',
            deploySlug: slug,
          },
        );
        const parsed = JSON.parse(value);
        expect(parsed.deploySlug).toBe(slug);
      });

      it('prefers context.deploySlug over process.env.THONNAS_DEPLOY_SLUG', () => {
        const originalSlug = process.env.THONNAS_DEPLOY_SLUG;
        try {
          process.env.THONNAS_DEPLOY_SLUG = 'from-env';
          const registry = new GeneratorRegistry();
          const value = registry.generate(
            { type: 'script', script: 'generate-env-test' },
            'env:comp:prefer-deploy-slug-context',
            {
              componentDir: tmpDir,
              env: 'beta',
              exportName: 'Y',
              deploySlug: 'from-context',
            },
          );
          const parsed = JSON.parse(value);
          expect(parsed.deploySlug).toBe('from-context');
        } finally {
          if (originalSlug !== undefined) {
            process.env.THONNAS_DEPLOY_SLUG = originalSlug;
          } else {
            delete process.env.THONNAS_DEPLOY_SLUG;
          }
        }
      });

      it('passes all environment variables together', () => {
        const registry = new GeneratorRegistry();
        const projectRoot = '/my/project';
        const rootDomain = 'myapp.example.com';
        const gitTag = 'v3.1.0';
        const deploySlug = 'prod-stack-a';
        const value = registry.generate(
          { type: 'script', script: 'generate-env-test' },
          'env:comp:all-env-test',
          {
            componentDir: tmpDir,
            env: 'production',
            exportName: 'FULL_TEST',
            projectRoot,
            rootDomain,
            infraGitTag: gitTag,
            deploySlug,
          },
        );
        const parsed = JSON.parse(value);
        expect(parsed.env).toBe('production');
        expect(parsed.exportName).toBe('FULL_TEST');
        expect(parsed.projectRoot).toBe(projectRoot);
        expect(parsed.rootDomain).toBe(rootDomain);
        expect(parsed.gitTag).toBe(gitTag);
        expect(parsed.deploySlug).toBe(deploySlug);
        expect(parsed.componentDir).toBe(tmpDir);
      });

      it('does not set environment variables when not provided', () => {
        const registry = new GeneratorRegistry();
        const value = registry.generate(
          { type: 'script', script: 'generate-env-test' },
          'env:comp:minimal-env-test',
          {
            componentDir: tmpDir,
            env: 'development',
            exportName: 'MINIMAL',
            // projectRoot, rootDomain, infraGitTag, deploySlug not provided
          },
        );
        const parsed = JSON.parse(value);
        expect(parsed.env).toBe('development');
        expect(parsed.exportName).toBe('MINIMAL');
        expect(parsed.componentDir).toBe(tmpDir);
        // These should be empty strings when not provided
        expect(parsed.projectRoot).toBe('');
        expect(parsed.rootDomain).toBe('');
        // gitTag might be empty or from process.env, so we just check it's a string
        expect(typeof parsed.gitTag).toBe('string');
        expect(typeof parsed.deploySlug).toBe('string');
      });

      it('preserves existing process.env variables', () => {
        const originalPath = process.env.PATH;
        const originalHome = process.env.HOME;
        try {
          process.env.TEST_CUSTOM_VAR = 'custom-value';
          const registry = new GeneratorRegistry();
          const value = registry.generate(
            { type: 'script', script: 'generate-env-test' },
            'env:comp:preserve-env-test',
            {
              componentDir: tmpDir,
              env: 'development',
              exportName: 'PRESERVE',
              projectRoot: '/test/root',
            },
          );
          // Verify the script executed (would fail if env wasn't preserved)
          const parsed = JSON.parse(value);
          expect(parsed.projectRoot).toBe('/test/root');
        } finally {
          if (originalPath !== undefined) {
            process.env.PATH = originalPath;
          }
          if (originalHome !== undefined) {
            process.env.HOME = originalHome;
          }
          delete process.env.TEST_CUSTOM_VAR;
        }
      });
    });
  });

  describe('unknown generator type', () => {
    it('throws error for unknown type', () => {
      const registry = new GeneratorRegistry();
      expect(() =>
        registry.generate(
          { type: 'unknownType' as any },
          'env:comp:test',
        ),
      ).toThrow('Unknown generator type "unknownType".');
    });
  });
});

