import { isProcessAlive } from '../process-alive';

describe('isProcessAlive', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is true for the current process', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });

  it('is false for a pid that does not exist', () => {
    expect(isProcessAlive(9999999)).toBe(false);
  });

  it('treats EPERM as alive (process exists, no permission)', () => {
    jest.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('nope'), { code: 'EPERM' });
    });
    expect(isProcessAlive(12345)).toBe(true);
  });

  it('treats ESRCH as dead', () => {
    jest.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    });
    expect(isProcessAlive(12345)).toBe(false);
  });
});

