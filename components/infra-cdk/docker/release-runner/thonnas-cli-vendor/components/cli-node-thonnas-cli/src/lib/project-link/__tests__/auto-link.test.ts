import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { autoLinkForSignedInUser, resetAutoLinkAttempts } from '../auto-link';
import { ProjectLinkError } from '../project-link-client';
import { ProjectLinkStore } from '../project-link-store';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const link = { projectId: 'a'.repeat(24), projectName: 'demo' };

describe('autoLinkForSignedInUser', () => {
  let root: string;
  beforeEach(() => {
    resetAutoLinkAttempts();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'autolink-'));
    fs.writeJsonSync(path.join(root, 'thonnas-package.json'), { name: 'demo' });
  });
  afterEach(() => fs.removeSync(root));

  it('resolves the project of a signed-in user once per process and registry', async () => {
    const ensure = jest.fn().mockResolvedValue(link);
    const args = { registryUrl: 'http://r', token: 't', root, ensure };
    expect(await autoLinkForSignedInUser(args)).toEqual(link);
    expect(await autoLinkForSignedInUser(args)).toBeNull(); // not tried twice in one process (the stub cached nothing)
    expect(await autoLinkForSignedInUser({ ...args, registryUrl: 'http://other' })).toEqual(link);
    expect(ensure.mock.calls.map(([o]) => o.registryUrl)).toEqual(['http://r', 'http://other']);
  });

  it('answers from the cache without asking', async () => {
    await ProjectLinkStore.write(link, root, 'http://r');
    const ensure = jest.fn();
    expect(await autoLinkForSignedInUser({ registryUrl: 'http://r', token: 't', root, ensure })).toEqual(link);
    expect(ensure).not.toHaveBeenCalled();
  });

  it('ignores the block an older CLI wrote into the manifest: the name is asked for', async () => {
    fs.writeJsonSync(path.join(root, 'thonnas-package.json'), { name: 'demo', thonnas: { marketplace_project: { id: 'b'.repeat(24), name: 'demo' } } });
    const ensure = jest.fn().mockResolvedValue(link);
    expect(await autoLinkForSignedInUser({ registryUrl: 'http://r', token: 't', root, ensure })).toEqual(link);
    expect(ensure).toHaveBeenCalledTimes(1);
  });

  it('never resolves outside a Thonnas project, and never throws or warns on a failure', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'autolink-empty-'));
    const ensure = jest.fn();
    expect(await autoLinkForSignedInUser({ registryUrl: 'http://r', token: 't', root: empty, ensure })).toBeNull();
    expect(ensure).not.toHaveBeenCalled();
    for (const failure of [new Error('down'), new ProjectLinkError('unreachable', 'offline'), new ProjectLinkError('server_error', 'HTTP 500', 500)]) {
      resetAutoLinkAttempts();
      expect(await autoLinkForSignedInUser({ registryUrl: 'http://r', token: 't', root, ensure: jest.fn().mockRejectedValue(failure) })).toBeNull();
    }
    fs.removeSync(empty);
  });
});

