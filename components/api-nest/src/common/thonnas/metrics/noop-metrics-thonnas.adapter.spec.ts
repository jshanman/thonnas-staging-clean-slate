import { NoopMetricsThonnasAdapter } from './noop-metrics-thonnas.adapter';

describe('NoopMetricsThonnasAdapter', () => {
  it('should not throw on recordCounter and addEvent', () => {
    const adapter = new NoopMetricsThonnasAdapter();
    expect(() => adapter.recordCounter('user.login', 1, { aggregate_id: 'u1' })).not.toThrow();
    expect(() => adapter.addEvent('signup', {})).not.toThrow();
  });
});

