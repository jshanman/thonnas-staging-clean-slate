import { THONNAS_CONTRACTS_EVENTS_IMPL } from '../thonnas-contracts.tokens';
import { resolveThonnasEventsExports } from './resolve-thonnas-events-exports';

class VendorEventsModule {}

describe('resolveThonnasEventsExports', () => {
  it('exports the contract token when this module binds it (noop)', () => {
    expect(
      resolveThonnasEventsExports(
        [],
        [{ provide: THONNAS_CONTRACTS_EVENTS_IMPL, useValue: { publish: async () => undefined } }],
      ),
    ).toEqual([THONNAS_CONTRACTS_EVENTS_IMPL]);
  });

  it('re-exports vendor imports when providers are empty (tm-events-sns IMPL)', () => {
    expect(resolveThonnasEventsExports([VendorEventsModule], [])).toEqual([VendorEventsModule]);
  });
});

