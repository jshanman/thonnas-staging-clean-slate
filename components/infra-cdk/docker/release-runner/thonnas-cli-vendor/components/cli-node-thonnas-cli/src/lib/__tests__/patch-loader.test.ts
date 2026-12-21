/**
 * Unit tests for PatchLoader
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { PatchLoader } from '../patch-loader';
import { PatchManifest } from '../types/patch';

describe('PatchLoader', () => {
  let tempDir: string;
  let packagePath: string;

  beforeEach(async () => {
    // Create temp directory for test package
    tempDir = path.join(os.tmpdir(), `patchloader-test-${Date.now()}`);
    packagePath = path.join(tempDir, 'package');
    await fs.ensureDir(packagePath);
  });

  afterEach(async () => {
    // Clean up
    if (await fs.pathExists(tempDir)) {
      await fs.remove(tempDir);
    }
  });

  /**
   * Helper: Create a mock patch manifest
   */
  async function createMockManifest(manifest: PatchManifest): Promise<void> {
    const manifestPath = path.join(packagePath, 'patches', 'manifest.json');
    await fs.ensureDir(path.dirname(manifestPath));
    await fs.writeJSON(manifestPath, manifest);
  }

  /**
   * Helper: Create a mock patch file
   */
  async function createMockPatchFile(patchFile: string, content: string): Promise<void> {
    const patchPath = path.join(packagePath, patchFile);
    await fs.ensureDir(path.dirname(patchPath));
    await fs.writeFile(patchPath, content, 'utf-8');
  }

  /**
   * Helper: Create a mock intent file
   */
  async function createMockIntentFile(intentFile: string, content: string): Promise<void> {
    const intentPath = path.join(packagePath, intentFile);
    await fs.ensureDir(path.dirname(intentPath));
    await fs.writeFile(intentPath, content, 'utf-8');
  }

  describe('loadManifest()', () => {
    it('should load and parse a valid manifest', async () => {
      const mockManifest: PatchManifest = {
        package: '@thonnas/api-nest',
        version: '1.0.0',
        package_type: 'component',
        patches: [
          {
            id: 'initial-install',
            type: 'initial',
            description: 'Initial installation',
            intent_file: 'patches/intent/1.0.0.md',
            files: [],
            external_files: [],
          },
        ],
      };

      await createMockManifest(mockManifest);

      const loader = new PatchLoader(packagePath);
      const manifest = await loader.loadManifest();

      expect(manifest).toEqual(mockManifest);
      expect(manifest.package).toBe('@thonnas/api-nest');
      expect(manifest.version).toBe('1.0.0');
      expect(manifest.patches.length).toBe(1);
    });

    it('should throw error if manifest file does not exist', async () => {
      const loader = new PatchLoader(packagePath);

      await expect(loader.loadManifest()).rejects.toThrow(
        /Could not load patch manifest/
      );
    });

    it('should throw error if manifest is invalid JSON', async () => {
      const manifestPath = path.join(packagePath, 'patches', 'manifest.json');
      await fs.ensureDir(path.dirname(manifestPath));
      await fs.writeFile(manifestPath, 'INVALID JSON{', 'utf-8');

      const loader = new PatchLoader(packagePath);

      await expect(loader.loadManifest()).rejects.toThrow();
    });

    it('should handle manifest with multiple patches', async () => {
      const mockManifest: PatchManifest = {
        package: '@thonnas/api-nest',
        version: '1.1.0',
        package_type: 'component',
        patches: [
          {
            id: 'initial-install',
            type: 'initial',
            description: 'Initial installation',
            intent_file: 'patches/intent/1.0.0.md',
            files: [],
            external_files: [],
          },
          {
            id: 'upgrade-1.0.0-to-1.1.0',
            type: 'incremental',
            from_version: '1.0.0',
            to_version: '1.1.0',
            description: 'Upgrade to 1.1.0',
            intent_file: 'patches/intent/1.1.0.md',
            files: [],
            external_files: [],
          },
        ],
      };

      await createMockManifest(mockManifest);

      const loader = new PatchLoader(packagePath);
      const manifest = await loader.loadManifest();

      expect(manifest.patches.length).toBe(2);
      expect(manifest.patches[0].type).toBe('initial');
      expect(manifest.patches[1].type).toBe('incremental');
    });
  });

  describe('getInitialPatch()', () => {
    it('should return initial patch', async () => {
      const mockManifest: PatchManifest = {
        package: '@thonnas/api-nest',
        version: '1.0.0',
        package_type: 'component',
        patches: [
          {
            id: 'initial-install',
            type: 'initial',
            description: 'Initial installation',
            intent_file: 'patches/intent/1.0.0.md',
            files: [],
            external_files: [],
          },
        ],
      };

      await createMockManifest(mockManifest);

      const loader = new PatchLoader(packagePath);
      await loader.loadManifest();

      const initialPatch = loader.getInitialPatch();

      expect(initialPatch).not.toBeNull();
      expect(initialPatch!.type).toBe('initial');
      expect(initialPatch!.id).toBe('initial-install');
    });

    it('should return null if no initial patch exists', async () => {
      const mockManifest: PatchManifest = {
        package: '@thonnas/api-nest',
        version: '1.1.0',
        package_type: 'component',
        patches: [
          {
            id: 'upgrade',
            type: 'incremental',
            from_version: '1.0.0',
            to_version: '1.1.0',
            description: 'Upgrade',
            intent_file: 'patches/intent/1.1.0.md',
            files: [],
            external_files: [],
          },
        ],
      };

      await createMockManifest(mockManifest);

      const loader = new PatchLoader(packagePath);
      await loader.loadManifest();

      const initialPatch = loader.getInitialPatch();

      expect(initialPatch).toBeNull();
    });

    it('should throw error if manifest not loaded', () => {
      const loader = new PatchLoader(packagePath);

      expect(() => loader.getInitialPatch()).toThrow(
        /Manifest not loaded/
      );
    });
  });

  describe('getIncrementalPatch()', () => {
    it('should return correct incremental patch', async () => {
      const mockManifest: PatchManifest = {
        package: '@thonnas/api-nest',
        version: '1.1.0',
        package_type: 'component',
        patches: [
          {
            id: 'upgrade-1.0.0-to-1.1.0',
            type: 'incremental',
            from_version: '1.0.0',
            to_version: '1.1.0',
            description: 'Upgrade',
            intent_file: 'patches/intent/1.1.0.md',
            files: [],
            external_files: [],
          },
        ],
      };

      await createMockManifest(mockManifest);

      const loader = new PatchLoader(packagePath);
      await loader.loadManifest();

      const patch = loader.getIncrementalPatch('1.0.0', '1.1.0');

      expect(patch).not.toBeNull();
      expect(patch!.from_version).toBe('1.0.0');
      expect(patch!.to_version).toBe('1.1.0');
    });

    it('should return null if patch not found', async () => {
      const mockManifest: PatchManifest = {
        package: '@thonnas/api-nest',
        version: '1.0.0',
        package_type: 'component',
        patches: [],
      };

      await createMockManifest(mockManifest);

      const loader = new PatchLoader(packagePath);
      await loader.loadManifest();

      const patch = loader.getIncrementalPatch('1.0.0', '1.1.0');

      expect(patch).toBeNull();
    });

    it('should throw error if manifest not loaded', () => {
      const loader = new PatchLoader(packagePath);

      expect(() => loader.getIncrementalPatch('1.0.0', '1.1.0')).toThrow(
        /Manifest not loaded/
      );
    });
  });

  describe('loadIntent()', () => {
    it('should load intent file content', async () => {
      const intentContent = '# Version 1.0.0 Intent\n\nThis is the intent documentation.';
      const intentFile = 'patches/intent/1.0.0.md';

      await createMockIntentFile(intentFile, intentContent);

      const mockPatch = {
        id: 'initial',
        type: 'initial' as const,
        description: 'Initial',
        intent_file: intentFile,
        files: [],
        external_files: [],
      };

      const loader = new PatchLoader(packagePath);
      const content = await loader.loadIntent(mockPatch);

      expect(content).toBe(intentContent);
    });

    it('should return empty string if intent file not found', async () => {
      const mockPatch = {
        id: 'initial',
        type: 'initial' as const,
        description: 'Initial',
        intent_file: 'patches/intent/non-existent.md',
        files: [],
        external_files: [],
      };

      const loader = new PatchLoader(packagePath);
      const content = await loader.loadIntent(mockPatch);

      expect(content).toBe('');
    });
  });

  describe('loadPatchContent()', () => {
    it('should load patch file content', async () => {
      const patchContent = 'diff --git a/file.ts\n+++ Added line';
      const patchFile = 'patches/initial/file.ts.patch';

      await createMockPatchFile(patchFile, patchContent);

      const mockPatchFile = {
        target_path: 'components/api-nest/src/file.ts',
        patch_file: patchFile,
        operation: 'create' as const,
        ai_hints: [],
      };

      const loader = new PatchLoader(packagePath);
      const content = await loader.loadPatchContent(mockPatchFile);

      expect(content).toBe(patchContent);
    });

    it('should throw error if patch file not found', async () => {
      const mockPatchFile = {
        target_path: 'components/api-nest/src/file.ts',
        patch_file: 'patches/initial/non-existent.patch',
        operation: 'create' as const,
        ai_hints: [],
      };

      const loader = new PatchLoader(packagePath);

      await expect(loader.loadPatchContent(mockPatchFile)).rejects.toThrow(
        /Could not load patch file/
      );
    });
  });

  describe('validatePatch()', () => {
    it('should return true if all files exist', async () => {
      const patchFile1 = 'patches/initial/file1.ts.patch';
      const patchFile2 = 'patches/initial/file2.ts.patch';
      const intentFile = 'patches/intent/1.0.0.md';

      await createMockPatchFile(patchFile1, 'patch1');
      await createMockPatchFile(patchFile2, 'patch2');
      await createMockIntentFile(intentFile, 'intent');

      const mockPatch = {
        id: 'initial',
        type: 'initial' as const,
        description: 'Initial',
        intent_file: intentFile,
        files: [
          {
            target_path: 'components/api-nest/src/file1.ts',
            patch_file: patchFile1,
            operation: 'create' as const,
            ai_hints: [],
          },
          {
            target_path: 'components/api-nest/src/file2.ts',
            patch_file: patchFile2,
            operation: 'create' as const,
            ai_hints: [],
          },
        ],
        external_files: [],
      };

      const loader = new PatchLoader(packagePath);
      const valid = await loader.validatePatch(mockPatch);

      expect(valid).toBe(true);
    });

    it('should return false if patch file missing', async () => {
      const patchFile1 = 'patches/initial/file1.ts.patch';
      const patchFile2 = 'patches/initial/missing.patch';

      await createMockPatchFile(patchFile1, 'patch1');
      // patchFile2 not created

      const mockPatch = {
        id: 'initial',
        type: 'initial' as const,
        description: 'Initial',
        intent_file: 'patches/intent/1.0.0.md',
        files: [
          {
            target_path: 'components/api-nest/src/file1.ts',
            patch_file: patchFile1,
            operation: 'create' as const,
            ai_hints: [],
          },
          {
            target_path: 'components/api-nest/src/file2.ts',
            patch_file: patchFile2,
            operation: 'create' as const,
            ai_hints: [],
          },
        ],
        external_files: [],
      };

      const loader = new PatchLoader(packagePath);
      const valid = await loader.validatePatch(mockPatch);

      expect(valid).toBe(false);
    });

    it('should still return true if intent file missing (optional)', async () => {
      const patchFile1 = 'patches/initial/file1.ts.patch';

      await createMockPatchFile(patchFile1, 'patch1');
      // Intent file not created (optional)

      const mockPatch = {
        id: 'initial',
        type: 'initial' as const,
        description: 'Initial',
        intent_file: 'patches/intent/missing.md',
        files: [
          {
            target_path: 'components/api-nest/src/file1.ts',
            patch_file: patchFile1,
            operation: 'create' as const,
            ai_hints: [],
          },
        ],
        external_files: [],
      };

      const loader = new PatchLoader(packagePath);
      const valid = await loader.validatePatch(mockPatch);

      // Should still be valid (intent is optional)
      expect(valid).toBe(true);
    });
  });

  describe('getPackagePath()', () => {
    it('should return package path', () => {
      const loader = new PatchLoader(packagePath);

      expect(loader.getPackagePath()).toBe(packagePath);
    });
  });

  describe('getManifest()', () => {
    it('should return null if not loaded', () => {
      const loader = new PatchLoader(packagePath);

      expect(loader.getManifest()).toBeNull();
    });

    it('should return manifest after loading', async () => {
      const mockManifest: PatchManifest = {
        package: '@thonnas/api-nest',
        version: '1.0.0',
        package_type: 'component',
        patches: [],
      };

      await createMockManifest(mockManifest);

      const loader = new PatchLoader(packagePath);
      await loader.loadManifest();

      expect(loader.getManifest()).toEqual(mockManifest);
    });
  });
});


