import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { JourneysImpactHandlerRegistry } from '../journeys-impact-handler-registry';

describe('JourneysImpactHandlerRegistry', () => {
  let projectRoot: string;

  async function writeComponent(
    key: string,
    declaration: unknown,
    handlerBody: string,
  ): Promise<void> {
    const dir = path.join(projectRoot, 'components', key);
    await fs.mkdirp(dir);
    await fs.writeJson(path.join(dir, 'thonnas-package.json'), {
      name: `@thonnas/${key}`,
      version: '1.0.0',
      thonnas: {
        package_type: 'component',
        'config.thonnas.handlers': { 'journeys-impact': declaration },
      },
    });
    await fs.writeFile(path.join(dir, 'hook.js'), handlerBody, 'utf8');
  }

  beforeEach(async () => {
    projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'journeys-impact-hooks-'));
  });

  afterEach(async () => {
    await fs.remove(projectRoot);
  });

  it('discovers a declared hook (AC-9.1, AC-9.2)', async () => {
    await writeComponent(
      'alpha',
      { scope: 'component-local', technique: 'lexical', speed_hint: 'fast', handler: 'hook.js#check' },
      `exports.check = () => ({ touchedJourneyIds: ['alpha.journey'] });`,
    );
    const registry = new JourneysImpactHandlerRegistry(projectRoot);
    const hooks = await registry.discoverHooks();
    expect(hooks).toHaveLength(1);
    expect(hooks[0].unitKey).toBe('@thonnas/alpha');
    expect(hooks[0].declaration.scope).toBe('component-local');
  });

  it('runs a component-local hook only when the diff touches its own directory (AC-9.3)', async () => {
    await writeComponent(
      'alpha',
      { scope: 'component-local', technique: 'lexical', speed_hint: 'fast', handler: 'hook.js#check' },
      `exports.check = () => ({ touchedJourneyIds: ['alpha.journey'] });`,
    );
    const registry = new JourneysImpactHandlerRegistry(projectRoot);

    const outside = await registry.runHooks({
      changedFiles: [path.join(projectRoot, 'components', 'beta', 'src', 'index.ts')],
      allJourneys: [],
    });
    expect(outside.touchedByHook).toEqual({});

    const inside = await registry.runHooks({
      changedFiles: [path.join(projectRoot, 'components', 'alpha', 'src', 'index.ts')],
      allJourneys: [],
    });
    expect(inside.touchedByHook['@thonnas/alpha']).toEqual(['alpha.journey']);
  });

  it('runs a project-wide hook regardless of footprint, only under --include-hooks all (AC-9.3, AC-9.5)', async () => {
    await writeComponent(
      'beta',
      { scope: 'project-wide', technique: 'semantic', speed_hint: 'slow', handler: 'hook.js#check' },
      `exports.check = () => ({ touchedJourneyIds: ['beta.journey'] });`,
    );
    const registry = new JourneysImpactHandlerRegistry(projectRoot);
    const unrelatedChange = [path.join(projectRoot, 'components', 'alpha', 'src', 'index.ts')];

    const scoped = await registry.runHooks({
      includeHooks: 'component-scoped',
      changedFiles: unrelatedChange,
      allJourneys: [],
    });
    expect(scoped.touchedByHook).toEqual({});

    const all = await registry.runHooks({
      includeHooks: 'all',
      changedFiles: unrelatedChange,
      allJourneys: [],
    });
    expect(all.touchedByHook['@thonnas/beta']).toEqual(['beta.journey']);
  });

  it('surfaces optional coveredFiles from a hook, defaulting to none when omitted', async () => {
    await writeComponent(
      'alpha',
      { scope: 'component-local', technique: 'lexical', speed_hint: 'fast', handler: 'hook.js#check' },
      `exports.check = (p) => ({ touchedJourneyIds: ['alpha.journey'], coveredFiles: p.changedFiles });`,
    );
    await writeComponent(
      'beta',
      { scope: 'project-wide', technique: 'lexical', speed_hint: 'fast', handler: 'hook.js#check' },
      `exports.check = () => ({ touchedJourneyIds: ['beta.journey'] });`,
    );
    const registry = new JourneysImpactHandlerRegistry(projectRoot);
    const file = path.join(projectRoot, 'components', 'alpha', 'src', 'index.ts');
    const result = await registry.runHooks({ changedFiles: [file], allJourneys: [] });
    expect(result.coveredByHook['@thonnas/alpha']).toEqual([file]);
    expect(result.coveredByHook['@thonnas/beta']).toEqual([]);
  });

  it('runs no hooks at all under --include-hooks none (AC-9.5)', async () => {
    await writeComponent(
      'alpha',
      { scope: 'component-local', technique: 'lexical', speed_hint: 'fast', handler: 'hook.js#check' },
      `exports.check = () => ({ touchedJourneyIds: ['alpha.journey'] });`,
    );
    const registry = new JourneysImpactHandlerRegistry(projectRoot);
    const result = await registry.runHooks({
      includeHooks: 'none',
      changedFiles: [path.join(projectRoot, 'components', 'alpha', 'src', 'index.ts')],
      allJourneys: [],
    });
    expect(result.touchedByHook).toEqual({});
    expect(result.failed).toEqual([]);
  });

  it('degrades a throwing hook to "failed" without affecting other hooks (AC-9.4) — mixed two-hook fixture', async () => {
    await writeComponent(
      'alpha',
      { scope: 'component-local', technique: 'lexical', speed_hint: 'fast', handler: 'hook.js#check' },
      `exports.check = () => ({ touchedJourneyIds: ['alpha.journey'] });`,
    );
    await writeComponent(
      'beta',
      { scope: 'component-local', technique: 'lexical', speed_hint: 'fast', handler: 'hook.js#check' },
      `exports.check = () => { throw new Error('boom'); };`,
    );
    const registry = new JourneysImpactHandlerRegistry(projectRoot);
    const result = await registry.runHooks({
      changedFiles: [
        path.join(projectRoot, 'components', 'alpha', 'src', 'index.ts'),
        path.join(projectRoot, 'components', 'beta', 'src', 'index.ts'),
      ],
      allJourneys: [],
    });
    expect(result.touchedByHook['@thonnas/alpha']).toEqual(['alpha.journey']);
    expect(result.touchedByHook['@thonnas/beta']).toBeUndefined();
    expect(result.failed).toEqual([{ hookKey: '@thonnas/beta', reason: 'boom' }]);
  });

  it('degrades a hanging hook to "failed" after the timeout without affecting other hooks (AC-9.4)', async () => {
    await writeComponent(
      'alpha',
      { scope: 'component-local', technique: 'lexical', speed_hint: 'fast', handler: 'hook.js#check' },
      `exports.check = () => ({ touchedJourneyIds: ['alpha.journey'] });`,
    );
    await writeComponent(
      'beta',
      { scope: 'component-local', technique: 'semantic', speed_hint: 'slow', handler: 'hook.js#check' },
      `exports.check = () => new Promise(() => {});`,
    );
    const registry = new JourneysImpactHandlerRegistry(projectRoot);
    const result = await registry.runHooks({
      changedFiles: [
        path.join(projectRoot, 'components', 'alpha', 'src', 'index.ts'),
        path.join(projectRoot, 'components', 'beta', 'src', 'index.ts'),
      ],
      allJourneys: [],
    });
    expect(result.touchedByHook['@thonnas/alpha']).toEqual(['alpha.journey']);
    expect(result.failed[0].hookKey).toBe('@thonnas/beta');
    expect(result.failed[0].reason).toMatch(/timed out/);
  }, 15_000);

  it('propagates a failed hook as a thrown error under --strict (AC-9.4)', async () => {
    await writeComponent(
      'beta',
      { scope: 'component-local', technique: 'lexical', speed_hint: 'fast', handler: 'hook.js#check' },
      `exports.check = () => { throw new Error('boom'); };`,
    );
    const registry = new JourneysImpactHandlerRegistry(projectRoot);
    await expect(
      registry.runHooks({
        strict: true,
        changedFiles: [path.join(projectRoot, 'components', 'beta', 'src', 'index.ts')],
        allJourneys: [],
      }),
    ).rejects.toThrow(/boom/);
  });
});

