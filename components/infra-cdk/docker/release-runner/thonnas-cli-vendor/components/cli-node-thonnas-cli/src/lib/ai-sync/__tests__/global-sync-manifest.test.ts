/**
 * Manifest, ownership and path safety for the global sync (FEAT-017 Phase 3).
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import {
  annotatePlan,
  getGlobalSyncManifestPath,
  GlobalSyncManifest,
  GlobalSyncRefusedError,
  readGlobalSyncManifest,
  resolveGlobalOutputPath,
  runGlobalSync,
  sha256File,
  writeGlobalSyncManifest,
} from '../global-sync';
import { fakeRulesync } from './helpers/fake-rulesync';

const MANIFEST: GlobalSyncManifest = {
  version: 1,
  lastRun: '2026-01-01T00:00:00.000Z',
  status: 'complete',
  rulesyncVersion: '43.15.0',
  targets: ['claudecode', 'cursor'],
  features: ['rules', 'commands'],
  libs: [{ key: 'b', version: '1.0.0' }, { key: 'a', version: '2.0.0' }],
  outputs: [
    { path: '.claude/rules/z.md', kind: 'file', sha256: 'z' },
    { path: '.claude/commands/a.md', kind: 'file', sha256: 'a', sourceLib: 'a' },
  ],
};

describe('global sync manifest', () => {
  let home: string;

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-manifest-'));
  });

  afterEach(async () => {
    await fs.remove(home);
  });

  it('reads a missing manifest as absent', async () => {
    expect(await readGlobalSyncManifest(home)).toEqual({ manifest: null });
  });

  it('round-trips through the real writer with sorted libs and outputs, and leaves no temp file', async () => {
    await writeGlobalSyncManifest(home, MANIFEST);

    const { manifest } = await readGlobalSyncManifest(home);

    expect(manifest!.libs.map((l) => l.key)).toEqual(['a', 'b']);
    expect(manifest!.outputs.map((o) => o.path)).toEqual(['.claude/commands/a.md', '.claude/rules/z.md']);
    expect((await fs.readdir(path.dirname(getGlobalSyncManifestPath(home)))).filter((n) => n.includes('.tmp-'))).toEqual([]);
  });

  it('treats a newer version, a corrupt file and a wrong shape as untrusted', async () => {
    const file = getGlobalSyncManifestPath(home);
    await fs.outputJson(file, { ...MANIFEST, version: 2 });
    expect((await readGlobalSyncManifest(home)).untrusted).toMatch(/version 2.*update the CLI/);
    await fs.writeFile(file, '{ nope');
    expect((await readGlobalSyncManifest(home)).untrusted).toMatch(/unreadable/);
    await fs.outputJson(file, { hello: 'world' });
    expect((await readGlobalSyncManifest(home)).untrusted).toMatch(/not a global sync manifest/);
    expect((await readGlobalSyncManifest(home)).manifest).toBeNull();
  });

  describe('resolveGlobalOutputPath', () => {
    it.each([
      ['..', '../x.md'],
      ['nested ..', '.claude/rules/../../escape.md'],
      ['absolute posix', '/etc/passwd'],
      ['windows drive', 'C:/Users/x/.claude/rules/a.md'],
      ['windows drive backslash', 'C:\\Users\\x\\.claude\\rules\\a.md'],
      ['other tool', '.codex/x.md'],
      ['root file', '.claude/CLAUDE.md'],
      ['claude.json', '.claude.json'],
      ['settings', '.claude/settings.json'],
      ['cursor rules', '.cursor/rules/a.mdc'],
      ['empty', ''],
      ['dot segment', '.claude/./rules/a.md'],
      ['double slash', '.claude//rules/a.md'],
    ])('refuses %s', async (_name, rel) => {
      await expect(resolveGlobalOutputPath(home, rel)).rejects.toThrow(GlobalSyncRefusedError);
    });

    it('accepts the verified output directories', async () => {
      for (const rel of ['.claude/rules/a.md', '.claude/commands/a.md', '.claude/skills/s/SKILL.md', '.claude/agents/a.md', '.cursor/commands/a.md', '.cursor/skills/s/SKILL.md', '.cursor/agents/a.md']) {
        await expect(resolveGlobalOutputPath(home, rel)).resolves.toBe(path.join(home, ...rel.split('/')));
      }
    });

    it('accepts a symlinked allowed directory and refuses an escape through a symlinked subdirectory', async () => {
      const dotfiles = path.join(home, '..', `dotfiles-${path.basename(home)}`);
      await fs.ensureDir(dotfiles);
      const outside = path.join(home, '..', `outside-${path.basename(home)}`);
      await fs.ensureDir(outside);
      try {
        await fs.ensureDir(path.join(home, '.claude'));
        await fs.symlink(dotfiles, path.join(home, '.claude', 'commands'), 'junction');
        await fs.ensureDir(path.join(home, '.cursor', 'skills'));
        await fs.symlink(outside, path.join(home, '.cursor', 'skills', 'sneaky'), 'junction');
      } catch {
        await fs.remove(dotfiles);
        await fs.remove(outside);
        return;
      }
      await expect(resolveGlobalOutputPath(home, '.claude/commands/a.md')).resolves.toBeDefined();
      await expect(resolveGlobalOutputPath(home, '.cursor/skills/sneaky/SKILL.md')).rejects.toThrow(GlobalSyncRefusedError);
      await fs.remove(dotfiles);
      await fs.remove(outside);
    });
  });

  describe('ownership', () => {
    it('marks a recorded, unchanged file owned and a changed one userEdited', async () => {
      const owned = path.join(home, '.claude', 'commands', 'a.md');
      const edited = path.join(home, '.claude', 'commands', 'b.md');
      const fresh = path.join(home, '.claude', 'commands', 'c.md');
      await fs.outputFile(owned, 'same');
      await fs.outputFile(edited, 'edited');
      const manifest: GlobalSyncManifest = {
        ...MANIFEST,
        outputs: [
          { path: '.claude/commands/a.md', kind: 'file', sha256: await sha256File(owned) },
          { path: '.claude/commands/b.md', kind: 'file', sha256: 'old-hash' },
        ],
      };
      const entry = (p: string, exists: boolean) => ({ path: p, feature: 'commands' as const, tool: 'claudecode', exists });

      const [a, b, c] = await annotatePlan([entry(owned, true), entry(edited, true), entry(fresh, false)], manifest, home);

      expect(a).toMatchObject({ owned: true, userEdited: false, relative: '.claude/commands/a.md' });
      expect(b).toMatchObject({ owned: false, userEdited: true });
      expect(c).toMatchObject({ owned: false, userEdited: false });
    });

    it('treats a recorded entry without a hash (incomplete run) as not owned', async () => {
      const file = path.join(home, '.claude', 'commands', 'a.md');
      await fs.outputFile(file, 'x');
      const manifest: GlobalSyncManifest = { ...MANIFEST, outputs: [{ path: '.claude/commands/a.md', kind: 'file' }] };
      const [a] = await annotatePlan([{ path: file, feature: 'commands', tool: 'claudecode', exists: true }], manifest, home);
      expect(a).toMatchObject({ owned: false, userEdited: false });
    });
  });

  describe('manifest snapshot for a fixture lib (AC-8.4)', () => {
    let globalHome: string;
    let saved: string | undefined;

    beforeEach(async () => {
      globalHome = path.join(home, 'g');
      saved = process.env.THONNAS_GLOBAL_HOME;
      process.env.THONNAS_GLOBAL_HOME = globalHome;
      delete process.env.HOME_DIR;
    });

    afterEach(() => {
      if (saved === undefined) delete process.env.THONNAS_GLOBAL_HOME;
      else process.env.THONNAS_GLOBAL_HOME = saved;
    });

    it('is stable, sorted, home-relative and free of absolute paths', async () => {
      const lib = path.join(globalHome, '.thonnas', 'libs', 'fx-rules');
      await fs.outputJson(path.join(lib, 'thonnas-package.json'), { name: '@thonnas/fx-rules', version: '1.0.0', thonnas: { package_type: 'lib', key: 'fx-rules', lib_type: 'sdk' } });
      await fs.outputFile(path.join(lib, '.rulesync', 'rules', 'style.md'), '# style\n');
      await fs.outputFile(path.join(lib, '.rulesync', 'commands', 'plan.md'), 'plan');

      await runGlobalSync({ rulesyncGenerate: fakeRulesync().generate as any, quiet: true } as any);

      const { manifest } = await readGlobalSyncManifest(globalHome);
      const normalized = { ...manifest!, lastRun: '<time>', rulesyncVersion: '<version>' };
      const hash = async (rel: string) => sha256File(path.join(globalHome, ...rel.split('/')));
      expect(normalized).toEqual({
        version: 1,
        lastRun: '<time>',
        status: 'complete',
        rulesyncVersion: '<version>',
        targets: ['claudecode', 'cursor'],
        features: ['rules', 'commands', 'skills', 'subagents'],
        libs: [{ key: 'fx-rules', version: '1.0.0' }],
        outputs: [
          { path: '.claude/commands/plan.md', kind: 'file', sourceLib: 'fx-rules', sha256: await hash('.claude/commands/plan.md') },
          { path: '.claude/rules/fx-rules--style.md', kind: 'file', sourceLib: 'fx-rules', sha256: await hash('.claude/rules/fx-rules--style.md') },
          { path: '.claude/rules/thonnas-global-lib-registry.md', kind: 'file', sha256: await hash('.claude/rules/thonnas-global-lib-registry.md') },
          { path: '.cursor/commands/plan.md', kind: 'file', sourceLib: 'fx-rules', sha256: await hash('.cursor/commands/plan.md') },
        ],
      });
      expect(JSON.stringify(manifest)).not.toContain(globalHome.replace(/\\/g, '\\\\'));
    });
  });
});

