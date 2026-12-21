/// <reference types="jest" />
/**
 * Regression: additive-context apply must not drop generic repeated lines
 * (e.g. bare `{` / `},`) from a second module's struct-literal addition just
 * because identical text already exists elsewhere in the file from an
 * earlier module's entry. See patch-applier.ts tryApplyAdditiveContextPatch.
 */
import { describe, it, expect, afterEach, beforeEach } from '@jest/globals';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs-extra';
import { exec } from 'child_process';
import { promisify } from 'util';
import { PatchApplier } from '../patch-applier';
import { PatchFile } from '../types/patch';

const execAsync = promisify(exec);

const MODULES_GO_BASE = `package app

import (
	"thonnas/api-go/internal/appmodule"
)

func GetModuleMetadata() []*ModuleMetadata {
	return []*ModuleMetadata{
		{
			Name:      "health",
			Imports:   []string{},
			BuildFunc: appmodule.BuildHealthModule,
			WireFunc:  appmodule.WireHealthModule,
		},
	}
}
`;

// @intent Patch adding a second module's struct entry, whose `{`/`},` lines
// are textually identical to the first module's own `{`/`},` lines.
const SECOND_MODULE_PATCH = `diff --git a/components/api-go/internal/app/modules.go b/components/api-go/internal/app/modules.go
index 1111111..2222222 100644
--- a/components/api-go/internal/app/modules.go
+++ b/components/api-go/internal/app/modules.go
@@ -11,5 +11,10 @@
 			WireFunc:  appmodule.WireHealthModule,
 		},
+		{
+			Name:      "mqtt",
+			BuildFunc: tmmqtt.BuildMQTTModule,
+			WireFunc:  tmmqtt.WireMQTTModule,
+		},
 	}
 }
`;

describe('PatchApplier additive-context struct-literal dedup regression', () => {
  let testDir: string;
  let emptyGitTemplate: string;

  beforeEach(async () => {
    emptyGitTemplate = await fs.mkdtemp(path.join(os.tmpdir(), 'additive-struct-template-'));
    testDir = await fs.mkdtemp(path.join(os.tmpdir(), 'additive-struct-'));
    await execAsync('git init', {
      cwd: testDir,
      env: { ...process.env, GIT_TEMPLATE_DIR: emptyGitTemplate },
    });
    await execAsync('git config user.name "Test User"', { cwd: testDir });
    await execAsync('git config user.email "test@example.com"', { cwd: testDir });

    await fs.ensureDir(path.join(testDir, 'components', 'api-go', 'internal', 'app'));
    await fs.writeFile(
      path.join(testDir, 'components', 'api-go', 'internal', 'app', 'modules.go'),
      MODULES_GO_BASE,
    );
    await fs.writeJson(path.join(testDir, 'components', 'api-go', 'thonnas-package.json'), {
      name: '@thonnas/api-go',
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
        component_type: 'api',
        wiring_file: 'internal/app/modules.go',
      },
    });
    await execAsync('git add .', { cwd: testDir });
    await execAsync('git commit -m "init"', { cwd: testDir });
  });

  afterEach(async () => {
    if (testDir && (await fs.pathExists(testDir))) await fs.remove(testDir);
    if (emptyGitTemplate && (await fs.pathExists(emptyGitTemplate))) await fs.remove(emptyGitTemplate);
  });

  it('inserts the full struct-literal block, keeping its own braces', async () => {
    const patchFiles: PatchFile[] = [
      {
        patch_file: '001-modules-go.patch',
        target_path: 'components/api-go/internal/app/modules.go',
        operation: 'modify',
        special: 'module-wiring',
      },
    ];
    const patchContents = new Map([['001-modules-go.patch', SECOND_MODULE_PATCH]]);

    const applier = new PatchApplier(testDir, false);
    await applier.applyPatches(patchFiles, patchContents, '@thonnas/tm-mqtt');

    const result = await fs.readFile(
      path.join(testDir, 'components', 'api-go', 'internal', 'app', 'modules.go'),
      'utf-8',
    );

    // @intent The new entry must keep its own opening/closing braces, not just
    // the unique inner lines (Name/BuildFunc/WireFunc).
    expect(result).toContain('Name:      "mqtt",');
    expect(result).toMatch(/\{\s*\n\s*Name:\s+"mqtt",/);
    expect(result).toMatch(/WireFunc:\s+tmmqtt\.WireMQTTModule,\s*\n\s*\},/);

    // @intent Both entries' opening braces must be present (2 struct entries total).
    const openBraceCount = (result.match(/^\s*\{\s*$/gm) ?? []).length;
    expect(openBraceCount).toBe(2);
  });
});

