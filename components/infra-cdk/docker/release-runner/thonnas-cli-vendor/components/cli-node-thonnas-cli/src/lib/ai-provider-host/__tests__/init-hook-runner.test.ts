import * as os from 'os';

import * as fs from 'fs-extra';

import * as path from 'path';

import { EventEmitter } from 'events';

import { AiInitHookError, runInitHook } from '../init-hook-runner';

import type { AiInitHookContext } from '../contract';

import type { AiProviderManifest } from '../manifest-types';



function baseManifest(overrides: Partial<AiProviderManifest> = {}): AiProviderManifest {

  return {

    default_model: 'm',

    rules_format: 'agentsmd',

    runtime_entry: 'runtime.js',

    ...overrides,

  };

}



const ctx: AiInitHookContext = { projectRoot: '/proj', inputs: { a: '1' }, quiet: true, json: false };



/** Build a fake child process that emits `close` with the given code on next tick. */

function fakeSpawn(code: number, stderrText = '') {

  const calls: { command: string; args: string[] } = { command: '', args: [] };

  const spawn = jest.fn((command: string, args: string[]) => {

    calls.command = command;

    calls.args = args;

    const child = new EventEmitter() as EventEmitter & {

      stdin: { end: jest.Mock };

      stderr: EventEmitter;

    };

    child.stdin = { end: jest.fn() };

    child.stderr = new EventEmitter();

    process.nextTick(() => {

      if (stderrText) child.stderr.emit('data', Buffer.from(stderrText));

      child.emit('close', code);

    });

    return child as never;

  });

  return { spawn, calls };

}



describe('runInitHook', () => {

  let tmp: string;

  beforeEach(() => {

    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-init-hook-'));

    fs.writeJsonSync(path.join(tmp, 'thonnas-package.json'), {

      name: '@thonnas/mock-provider',

      version: '1.0.0',

      thonnas: { package_type: 'lib', key: 'mock-provider' },

    });

  });

  afterEach(() => fs.removeSync(tmp));



  it('is a no-op when no init_hook is declared', async () => {

    const { spawn } = fakeSpawn(0);

    const res = await runInitHook(tmp, baseManifest(), ctx, { spawn });

    expect(res.ran).toBe(false);

    expect(spawn).not.toHaveBeenCalled();

  });



  it('throws when the declared hook file is missing', async () => {

    const { spawn } = fakeSpawn(0);

    await expect(

      runInitHook(tmp, baseManifest({ init_hook: 'nope.sh' }), ctx, { spawn }),

    ).rejects.toBeInstanceOf(AiInitHookError);

  });



  it('runs JS hooks in-process via the default export', async () => {

    const hookPath = path.join(tmp, 'init.js');

    fs.writeFileSync(

      hookPath,

      `module.exports = async function runInitHook() {

        const ctx = JSON.parse(process.env.THONNAS_AI_INIT_CONTEXT || '{}');

        if (ctx.inputs?.a !== '1') throw new Error('missing context');

      };`,

    );

    const { spawn } = fakeSpawn(0);

    const res = await runInitHook(tmp, baseManifest({ init_hook: 'init.js' }), ctx, { spawn });

    expect(res.ran).toBe(true);

    expect(spawn).not.toHaveBeenCalled();

  });



  it('rejects when a JS hook throws', async () => {

    fs.writeFileSync(

      path.join(tmp, 'init.js'),

      'module.exports = async function runInitHook() { throw new Error("daemon not running"); };',

    );

    await expect(

      runInitHook(tmp, baseManifest({ init_hook: 'init.js' }), ctx),

    ).rejects.toThrow(/daemon not running/);

  });



  it('rejects JS hooks without a default export', async () => {

    fs.writeFileSync(path.join(tmp, 'init.js'), 'console.log("side effect only");');

    await expect(

      runInitHook(tmp, baseManifest({ init_hook: 'init.js' }), ctx),

    ).rejects.toThrow(/must default-export an async function/);

  });



  it('selects bash for .sh hooks', async () => {

    fs.writeFileSync(path.join(tmp, 'init.sh'), '#!/usr/bin/env bash');

    const { spawn, calls } = fakeSpawn(0);

    await runInitHook(tmp, baseManifest({ init_hook: 'init.sh' }), ctx, { spawn });

    expect(calls.command).toBe('bash');

  });



  it('rejects with stderr on non-zero shell exit', async () => {

    fs.writeFileSync(path.join(tmp, 'init.sh'), '#!/usr/bin/env bash');

    const { spawn } = fakeSpawn(2, 'daemon not running');

    await expect(

      runInitHook(tmp, baseManifest({ init_hook: 'init.sh' }), ctx, { spawn }),

    ).rejects.toThrow(/exited with code 2[\s\S]*daemon not running/);

  });

});



