import * as net from 'net';
import { isListening, isPortFree } from '../port-probe';

function listen(host: string): Promise<{ server: net.Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen({ port: 0, host }, () => resolve({ server, port: (server.address() as net.AddressInfo).port }));
  });
}

describe('isPortFree', () => {
  const open: net.Server[] = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
  });

  it('reports a free port as free and releases it afterwards', async () => {
    const { server, port } = await listen('127.0.0.1');
    await new Promise<void>((r) => server.close(() => r()));
    expect(await isPortFree(port, '127.0.0.1')).toBe(true);
    // the probe must not leave the port bound
    expect(await isPortFree(port, '127.0.0.1')).toBe(true);
  });

  it('reports a port held on the same interface as not free', async () => {
    const { server, port } = await listen('127.0.0.1');
    open.push(server);
    expect(await isPortFree(port, '127.0.0.1')).toBe(false);
  });

  it('reports a port held on all interfaces as not free for a loopback bind', async () => {
    const { server, port } = await listen('0.0.0.0');
    open.push(server);
    expect(await isPortFree(port, '127.0.0.1')).toBe(false);
  });

  it('treats an address that is not on this machine as an error, not as in use', async () => {
    await expect(isPortFree(40000, '203.0.113.7')).rejects.toMatchObject({
      code: expect.stringMatching(/EADDRNOTAVAIL|EINVAL/),
    });
  });
});

describe('isPortFree with a mocked net', () => {
  it('counts EACCES (OS-excluded range) as not free', async () => {
    jest.resetModules();
    jest.doMock('net', () => ({
      createServer: () => {
        const handlers: Record<string, (e?: unknown) => void> = {};
        return {
          once: (event: string, fn: (e?: unknown) => void) => {
            handlers[event] = fn;
          },
          listen: () => setImmediate(() => handlers.error?.(Object.assign(new Error('denied'), { code: 'EACCES' }))),
          close: (cb?: () => void) => cb?.(),
        };
      },
    }));
    const { isPortFree: mockedProbe } = await import('../port-probe');
    expect(await mockedProbe(1234, '0.0.0.0')).toBe(false);
    jest.dontMock('net');
    jest.resetModules();
  });
});

describe('isListening', () => {
  const open: net.Server[] = [];
  afterEach(async () => {
    await Promise.all(open.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
  });

  it('detects a listener on IPv4 loopback', async () => {
    const { server, port } = await listen('127.0.0.1');
    open.push(server);
    expect(await isListening(port)).toBe(true);
  });

  it('detects a listener on all interfaces', async () => {
    const { server, port } = await listen('0.0.0.0');
    open.push(server);
    expect(await isListening(port)).toBe(true);
  });

  it('reports a port nobody listens on as not listening', async () => {
    const { server, port } = await listen('127.0.0.1');
    await new Promise<void>((r) => server.close(() => r()));
    expect(await isListening(port)).toBe(false);
  });

  it('makes isPortFree false for a listener a bind test cannot see (forwarded Docker Desktop port)', async () => {
    jest.resetModules();
    // A bind always succeeds (as on Windows with Docker Desktop) but the connection is accepted
    jest.doMock('net', () => {
      const actual = jest.requireActual('net');
      return {
        ...actual,
        createServer: () => {
          const handlers: Record<string, () => void> = {};
          return {
            once: (event: string, fn: () => void) => {
              handlers[event] = fn;
            },
            listen: () => setImmediate(() => handlers.listening?.()),
            close: (cb?: () => void) => cb?.(),
          };
        },
        connect: () => {
          const handlers: Record<string, () => void> = {};
          setImmediate(() => handlers.connect?.());
          return {
            once: (event: string, fn: () => void) => {
              handlers[event] = fn;
            },
            destroy: () => undefined,
          };
        },
      };
    });
    const { isPortFree: probe } = await import('../port-probe');
    expect(await probe(80, '0.0.0.0')).toBe(false);
    jest.dontMock('net');
    jest.resetModules();
  });
});

