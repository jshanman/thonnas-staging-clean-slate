import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import { TransactionManager } from '../transaction-manager';

jest.mock('../git-validator', () => ({
  GitValidator: {
    getCurrentCommit: jest.fn(() => 'abc123'),
    getCurrentBranch: jest.fn(() => 'main'),
  },
}));

const releaseLockMock = jest.fn();
jest.mock('../lock-manager', () => ({
  LockManager: {
    releaseLock: jest.fn(() => releaseLockMock()),
  },
}));

const execSyncMock = jest.fn();
const execFileSyncMock = jest.fn();
jest.mock('child_process', () => ({
  execSync: (...args: any[]) => execSyncMock(...args),
  execFileSync: (...args: any[]) => execFileSyncMock(...args),
}));

const rollbackExecuteMock = jest.fn().mockResolvedValue({
  preservedFiles: [],
  cliOverlapFiles: [],
  stashKept: false,
  stashDropped: true,
  concurrentRestoreFailures: [],
});
jest.mock('../rollback-strategy', () => ({
  RollbackStrategy: jest.fn().mockImplementation(() => ({
    execute: rollbackExecuteMock,
  })),
}));

describe('TransactionManager', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'txn-'));
    jest.clearAllMocks();
    execSyncMock.mockImplementation((command: string) => {
      if (command.includes('status --porcelain')) {
        return '';
      }
      return '';
    });
  });

  afterEach(async () => {
    await fs.remove(tmpDir);
  });

  it('creates initial transaction log on begin()', async () => {
    const manager = new TransactionManager({
      transactionId: 'txn-1',
      command: 'component:install',
      projectRoot: tmpDir,
    });

    await manager.begin();

    const logPath = path.join(tmpDir, '.thonnas', 'transactions', 'txn-1.json');
    const exists = await fs.pathExists(logPath);
    expect(exists).toBe(true);

    const log = await fs.readJson(logPath);
    expect(log.status).toBe('in_progress');
    expect(log.command).toBe('component:install');
  });

  it('records operations and executes handler when not dry-run', async () => {
    const manager = new TransactionManager({
      transactionId: 'txn-2',
      command: 'install',
      projectRoot: tmpDir,
    });

    await manager.begin();

    const handler = jest.fn().mockResolvedValue('ok');
    const result = await manager.recordOperation(
      {
        step: 'apply',
        type: 'patch',
        target: 'pkg',
        files: ['components/api/app.ts'],
      },
      handler
    );

    expect(handler).toHaveBeenCalled();
    expect(result).toBe('ok');

    const logPath = path.join(tmpDir, '.thonnas', 'transactions', 'txn-2.json');
    const log = await fs.readJson(logPath);
    expect(log.operations).toHaveLength(1);
    expect(log.operations[0].status).toBe('completed');
  });

  it('skips handler execution in dry-run mode', async () => {
    const manager = new TransactionManager({
      transactionId: 'txn-3',
      command: 'install',
      projectRoot: tmpDir,
      dryRun: true,
    });

    await manager.begin();

    const handler = jest.fn();
    await manager.recordOperation(
      {
        step: 'apply',
        type: 'patch',
        target: 'pkg',
        files: ['file.ts'],
      },
      handler
    );

    expect(handler).not.toHaveBeenCalled();

    const logPath = path.join(tmpDir, '.thonnas', 'transactions', 'txn-3.json');
    const log = await fs.readJson(logPath);
    expect(log.operations[0].status).toBe('skipped');
  });

  it('marks transaction as completed on commit()', async () => {
    execSyncMock.mockImplementation((command: string) => {
      if (command.includes('status --porcelain')) {
        return '';
      }
      return '';
    });

    const manager = new TransactionManager({
      transactionId: 'txn-4',
      command: 'install',
      projectRoot: tmpDir,
    });

    await manager.begin();
    await manager.commit();

    const logPath = path.join(tmpDir, '.thonnas', 'transactions', 'txn-4.json');
    const log = await fs.readJson(logPath);
    expect(log.status).toBe('completed');
    expect(releaseLockMock).toHaveBeenCalled();
  });

  it('skips creating a git commit when the transaction recorded no files', async () => {
    const manager = new TransactionManager({
      transactionId: 'txn-noop',
      command: 'component:install',
      projectRoot: tmpDir,
    });

    await manager.begin();
    await manager.commit();

    expect(execFileSyncMock).not.toHaveBeenCalled();
  });

  it('skips creating a git commit when the recorded files ended up staging nothing', async () => {
    execSyncMock.mockImplementation((command: string) => {
      if (command.includes('diff --cached --name-only')) return ''; // nothing staged
      return '';
    });

    const manager = new TransactionManager({
      transactionId: 'txn-empty-diff',
      command: 'component:install',
      projectRoot: tmpDir,
    });

    await manager.begin();
    manager.trackCliFiles(['components/api-nest/thonnas-package.json']);
    await manager.commit();

    // `git add -- <files>` still runs (that's how we'd learn there's nothing to commit), but no commit follows.
    expect(execFileSyncMock).toHaveBeenCalledTimes(1);
    const [addBin, addArgs] = execFileSyncMock.mock.calls[0];
    expect(addBin).toBe('git');
    expect(addArgs).toEqual(['add', '--', 'components/api-nest/thonnas-package.json']);
  });

  it('stages only the transaction\'s own tracked files (never a blanket git add -A) and commits using setCommitSummary()', async () => {
    execSyncMock.mockImplementation((command: string) => {
      if (command.includes('diff --cached --name-only')) return 'components/api-nest/thonnas-package.json\n';
      return '';
    });

    const manager = new TransactionManager({
      transactionId: 'txn-real',
      command: 'component:install',
      projectRoot: tmpDir,
    });

    await manager.begin();
    manager.trackCliFiles(['components/api-nest/thonnas-package.json']);
    manager.setCommitSummary('component install @thonnas/api-nest@0.3.0-beta.10');
    await manager.commit();

    expect(execFileSyncMock).toHaveBeenCalledTimes(2);
    const [addBin, addArgs] = execFileSyncMock.mock.calls[0];
    expect(addBin).toBe('git');
    expect(addArgs).toEqual(['add', '--', 'components/api-nest/thonnas-package.json']);
    const [bin, args] = execFileSyncMock.mock.calls[1];
    expect(bin).toBe('git');
    expect(args).toEqual(['commit', '-m', 'thonnas: component install @thonnas/api-nest@0.3.0-beta.10\n\nTransaction: txn-real']);
  });

  it('falls back to the generic command label when setCommitSummary() was never called', async () => {
    execSyncMock.mockImplementation((command: string) => {
      if (command.includes('diff --cached --name-only')) return 'some-file.txt\n';
      return '';
    });

    const manager = new TransactionManager({
      transactionId: 'txn-fallback',
      command: 'component:install',
      projectRoot: tmpDir,
    });

    await manager.begin();
    manager.trackCliFiles(['some-file.txt']);
    await manager.commit();

    expect(execFileSyncMock).toHaveBeenCalledTimes(2);
    const [, args] = execFileSyncMock.mock.calls[1];
    expect(args[2]).toContain('thonnas: component:install');
  });

  it('records rollback metadata when rollback() is invoked', async () => {
    const manager = new TransactionManager({
      transactionId: 'txn-5',
      command: 'install',
      projectRoot: tmpDir,
    });

    await manager.begin();
    await manager.rollback(new Error('boom'));

    const logPath = path.join(tmpDir, '.thonnas', 'transactions', 'txn-5.json');
    const log = await fs.readJson(logPath);
    expect(log.status).toBe('rolled_back');
    expect(log.rollback.error).toBe('boom');
    expect(rollbackExecuteMock).toHaveBeenCalled();
  });
});



