import { NoopLoggerThonnasAdapter } from './noop-logger-thonnas.adapter';

describe('NoopLoggerThonnasAdapter', () => {
  it('should not throw on log methods', () => {
    const adapter = new NoopLoggerThonnasAdapter();
    expect(() => adapter.debug('x')).not.toThrow();
    expect(() => adapter.info('x', { k: true })).not.toThrow();
    expect(() => adapter.warn('x')).not.toThrow();
    expect(() => adapter.error('x')).not.toThrow();
  });
});

