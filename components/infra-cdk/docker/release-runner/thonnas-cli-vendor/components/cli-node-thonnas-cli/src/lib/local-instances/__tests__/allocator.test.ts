import { PortRangeExhaustedError } from '../../errors';
import { Logger } from '../../logger';
import { allocatePorts, AllocationInput } from '../allocator';
import { MergedPortEntry } from '../types';

const entry = (key: string, def: number, extra: Partial<MergedPortEntry> = {}): MergedPortEntry => ({
  key,
  default: def,
  bind: '0.0.0.0',
  remappable: true,
  component: 'c',
  ...extra,
});

function input(overrides: Partial<AllocationInput> = {}): AllocationInput {
  return {
    entries: [entry('WEB_PORT', 8080), entry('API_PORT', 3000)],
    primary: true,
    ordinal: 0,
    current: {},
    reservedByOthers: new Set(),
    range: { start: 20000, end: 20050 },
    env: {},
    probe: async () => true,
    ...overrides,
  };
}

describe('allocatePorts', () => {
  it('gives the primary its defaults when they are free', async () => {
    const result = await allocatePorts(input());
    expect(result.ports).toEqual({ WEB_PORT: 8080, API_PORT: 3000 });
    expect(result.defaults).toEqual({ WEB_PORT: 8080, API_PORT: 3000 });
  });

  it('gives a later instance default + 100 * ordinal', async () => {
    const result = await allocatePorts(input({ primary: false, ordinal: 2 }));
    expect(result.ports).toEqual({ WEB_PORT: 8280, API_PORT: 3200 });
  });

  it('skips a port that another process holds and falls back to the range', async () => {
    const probe = jest.fn(async (port: number) => port !== 8080 && port !== 20000);
    const result = await allocatePorts(input({ probe }));
    expect(result.ports.WEB_PORT).toBe(20001);
    expect(result.ports.API_PORT).toBe(3000);
  });

  it('skips ports reserved by another instance without probing them', async () => {
    const probe = jest.fn(async () => true);
    const result = await allocatePorts(input({ primary: false, ordinal: 1, reservedByOthers: new Set([8180]), probe }));
    expect(result.ports.WEB_PORT).toBe(20000);
    expect(probe).not.toHaveBeenCalledWith(8180, expect.anything());
  });

  it('keeps the ports an instance already reserved without probing', async () => {
    const probe = jest.fn(async () => false);
    const result = await allocatePorts(
      input({ primary: false, ordinal: 1, current: { WEB_PORT: 8199, API_PORT: 3199 }, probe }),
    );
    expect(result.ports).toEqual({ WEB_PORT: 8199, API_PORT: 3199 });
    expect(probe).not.toHaveBeenCalled();
  });

  it('re-allocates a sticky port that another instance has since reserved', async () => {
    const result = await allocatePorts(
      input({ primary: false, ordinal: 1, current: { WEB_PORT: 8199 }, reservedByOthers: new Set([8199]) }),
    );
    expect(result.ports.WEB_PORT).toBe(8180);
  });

  it('respects an explicit env value and reserves it', async () => {
    const result = await allocatePorts(input({ env: { WEB_PORT: '9999' } }));
    expect(result.ports.WEB_PORT).toBe(9999);
  });

  it('ignores an explicit env value that is not a port', async () => {
    const result = await allocatePorts(input({ env: { WEB_PORT: 'abc', API_PORT: '70000' } }));
    expect(result.ports).toEqual({ WEB_PORT: 8080, API_PORT: 3000 });
  });

  it('never hands the same port to two keys', async () => {
    const entries = [entry('A_PORT', 8080), entry('B_PORT', 8080)];
    const result = await allocatePorts(input({ entries }));
    expect(new Set(Object.values(result.ports)).size).toBe(2);
  });

  it('records the bind address so exposure matches the default', async () => {
    const result = await allocatePorts(input({ entries: [entry('DBG_PORT', 9229, { bind: '127.0.0.1' })] }));
    expect(result.bind).toEqual({ DBG_PORT: '127.0.0.1' });
  });

  it('passes the manifest bind address to the probe', async () => {
    const probe = jest.fn(async () => true);
    await allocatePorts(input({ entries: [entry('DBG_PORT', 9229, { bind: '127.0.0.1' })], probe }));
    expect(probe).toHaveBeenCalledWith(9229, '127.0.0.1');
  });

  it('skips entries that are not remappable', async () => {
    const entries = [entry('LITERAL_X_80', 80, { remappable: false }), entry('WEB_PORT', 8080)];
    const result = await allocatePorts(input({ entries }));
    expect(result.ports).toEqual({ WEB_PORT: 8080 });
  });

  it('lists every unplaced key when the range is exhausted', async () => {
    const error = await allocatePorts(input({ probe: async () => false })).catch((e) => e);
    expect(error).toBeInstanceOf(PortRangeExhaustedError);
    expect(error.exitCode).toBe(12);
    expect(error.unplaced).toEqual(['WEB_PORT', 'API_PORT']);
    expect(error.message).toContain('THONNAS_PORT_RANGE');
  });

  it('stops after the per-key probe cap', async () => {
    const probe = jest.fn(async () => false);
    const attempt = allocatePorts(
      input({ entries: [entry('WEB_PORT', 8080)], probe, maxProbesPerKey: 5, range: { start: 20000, end: 29999 } }),
    );
    await expect(attempt).rejects.toThrow(/within 5 probes per key/);
    expect(probe).toHaveBeenCalledTimes(5);
  });

  it('stops when the time budget is spent', async () => {
    let clock = 0;
    const probe = jest.fn(async () => {
      clock += 4000;
      return false;
    });
    const attempt = allocatePorts(
      input({ entries: [entry('WEB_PORT', 8080)], probe, budgetMs: 10_000, now: () => clock }),
    );
    await expect(attempt).rejects.toThrow(/stopped after 10000 ms/);
    expect(probe.mock.calls.length).toBeLessThan(10);
  });

  it('keeps the default of an instance whose own stack already runs, without probing it', async () => {
    const probe = jest.fn(async () => false);
    const result = await allocatePorts(input({ ownStack: async () => ({ running: true, heldPorts: null }), probe }));
    expect(result.ports).toEqual({ WEB_PORT: 8080, API_PORT: 3000 });
    expect(probe).not.toHaveBeenCalled();
  });

  it('still avoids ports reserved by others when the own stack runs', async () => {
    const result = await allocatePorts(
      input({
        ownStack: async () => ({ running: true, heldPorts: null }),
        reservedByOthers: new Set([8080]),
        probe: async () => true,
      }),
    );
    expect(result.ports.WEB_PORT).toBe(20000);
  });
});

describe('allocatePorts with a running stack that reports its held ports', () => {
  it('trusts a default the stack holds, without probing it', async () => {
    const probe = jest.fn(async () => false);
    const result = await allocatePorts(
      input({ ownStack: async () => ({ running: true, heldPorts: [8080, 3000] }), probe }),
    );
    expect(result.ports).toEqual({ WEB_PORT: 8080, API_PORT: 3000 });
    expect(probe).not.toHaveBeenCalled();
  });

  it('moves a key off a default that another project holds instead of failing (registry lost, stack on moved ports)', async () => {
    // The stack holds 20000 and 3000; 8080 is busy and is NOT one of the stack's ports
    const probe = jest.fn(async (port: number) => port !== 8080 && port !== 20000);
    const result = await allocatePorts(
      input({ ownStack: async () => ({ running: true, heldPorts: [20000, 3000] }), probe }),
    );
    expect(result.ports.API_PORT).toBe(3000);
    expect(result.ports.WEB_PORT).toBe(20001);
    // 8080 was probed (the stack does not hold it) and found busy, so it moved
    expect(probe).toHaveBeenCalledWith(8080, '0.0.0.0');
  });

  it('probes normally when the stack does not run', async () => {
    const probe = jest.fn(async () => true);
    await allocatePorts(input({ ownStack: async () => ({ running: false, heldPorts: [8080] }), probe }));
    expect(probe).toHaveBeenCalledWith(8080, '0.0.0.0');
  });

  it('asks the stack once, however many keys there are', async () => {
    const ownStack = jest.fn(async () => ({ running: true, heldPorts: [8080, 3000] }));
    await allocatePorts(input({ ownStack }));
    expect(ownStack).toHaveBeenCalledTimes(1);
  });
});

describe('allocatePorts verbose output', () => {
  it('reports each probe result and each trusted own-stack port at verbose level', async () => {
    const verbose = jest.spyOn(Logger, 'verbose').mockImplementation(() => undefined);
    const probe = jest.fn(async (port: number) => port !== 8080);
    await allocatePorts(
      input({ entries: [entry('WEB_PORT', 8080), entry('API_PORT', 3000)], probe, ownStack: async () => ({ running: true, heldPorts: [3000] }) }),
    );
    const lines = verbose.mock.calls.map((c) => String(c[0])).join('\n');
    expect(lines).toContain('WEB_PORT: port 8080 on 0.0.0.0 is in use');
    expect(lines).toMatch(/WEB_PORT: port 20000 on 0\.0\.0\.0 is free/);
    expect(lines).toContain("API_PORT: port 3000 is held by this instance's own running stack; not probed");
    verbose.mockRestore();
  });
});

