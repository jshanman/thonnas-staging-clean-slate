/**
 * A rulesync stand-in for unit tests: maps the staged .rulesync tree to the tool-global locations the real
 * rulesync 43.15 writes (verified in phases/phase-2 and phase-3 notes) and writes files under HOME_DIR.
 * Like the real tool it replaces existing files silently, skips byte-identical ones and never deletes.
 */
import * as fs from 'fs-extra';
import * as path from 'path';

interface Staged {
  feature: 'rules' | 'commands' | 'skills' | 'subagents';
  /** Output paths relative to the home, per tool. */
  outputs: Array<{ relative: string; content: Buffer }>;
}

async function collect(dir: string): Promise<string[]> {
  if (!(await fs.pathExists(dir))) return [];
  const out: string[] = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await collect(full)));
    else out.push(full);
  }
  return out.sort();
}

// @intent Translate a staged .rulesync tree into the files claudecode and cursor would receive
async function stagedOutputs(rulesyncRoot: string, targets: string[]): Promise<Staged[]> {
  const result: Staged[] = [];
  const add = async (feature: Staged['feature'], dirName: string, claudeDir: string, cursorDir: string | null) => {
    const outputs: Staged['outputs'] = [];
    for (const file of await collect(path.join(rulesyncRoot, dirName))) {
      const rel = path.relative(path.join(rulesyncRoot, dirName), file).split(path.sep).join('/');
      const content = await fs.readFile(file);
      if (targets.includes('claudecode')) outputs.push({ relative: `.claude/${claudeDir}/${rel}`, content });
      if (cursorDir && targets.includes('cursor')) outputs.push({ relative: `.cursor/${cursorDir}/${rel}`, content });
    }
    result.push({ feature, outputs });
  };
  await add('rules', 'rules', 'rules', null);
  await add('commands', 'commands', 'commands', 'commands');
  await add('skills', 'skills', 'skills', 'skills');
  await add('subagents', 'subagents', 'agents', 'agents');
  return result;
}

export interface FakeRulesync {
  generate: jest.Mock<Promise<Record<string, unknown>>, [Record<string, any>]>;
  /** Called for every non-dry, non-check generate, before files are written. */
  onWrite?: (options: Record<string, any>) => void | Promise<void>;
}

// @intent Build a jest-mocked rulesync.generate that behaves like the real one for the features thonnas uses
export function fakeRulesync(hooks: { onWrite?: (options: Record<string, any>) => void | Promise<void>; failWrite?: Error } = {}): FakeRulesync {
  const generate = jest.fn(async (options: Record<string, any>) => {
    const home = process.env.HOME_DIR as string;
    const rulesyncRoot = options.inputRoots[0] as string;
    const features = options.features as string[];
    const staged = (await stagedOutputs(rulesyncRoot, options.targets)).filter((s) => features.includes(s.feature));
    const result: Record<string, any> = { hasDiff: false };
    const keys: Record<string, string> = {
      rules: 'rulesPaths',
      commands: 'commandsPaths',
      skills: 'skillsPaths',
      subagents: 'subagentsPaths',
    };
    const writing = !options.dryRun && !options.check;
    if (writing) {
      await hooks.onWrite?.(options);
      if (hooks.failWrite) throw hooks.failWrite;
    }
    for (const entry of staged) {
      result[keys[entry.feature]] = entry.outputs.map((o) => o.relative);
      for (const output of entry.outputs) {
        const target = path.join(home, ...output.relative.split('/'));
        const existing = await fs.readFile(target).catch(() => null);
        const differs = !existing || !existing.equals(output.content);
        if (differs) result.hasDiff = true;
        if (writing && differs) {
          await fs.ensureDir(path.dirname(target));
          await fs.writeFile(target, output.content);
        }
      }
    }
    return result;
  });
  return { generate };
}

