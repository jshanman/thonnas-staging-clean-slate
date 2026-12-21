import * as net from 'net';

export const DEFAULT_PROBE_TIMEOUT_MS = 1000;
const CONNECT_TIMEOUT_MS = 500;

/**
 * Check whether something already accepts connections on a host port, on IPv4 and IPv6 loopback. A bind test
 * misses ports that Docker Desktop (and similar port forwarders) publish through their own proxy: binding
 * 0.0.0.0:80 still succeeds on Windows while a container holds it, so only a connection attempt reveals it.
 * A refused connection means free; an accepted one, or no answer within the limit, means taken.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Detect a listener a bind test cannot see, whatever runtime opened it
export async function isListening(port: number, timeoutMs: number = CONNECT_TIMEOUT_MS): Promise<boolean> {
  for (const host of ['127.0.0.1', '::1']) {
    const taken = await new Promise<boolean>((resolve) => {
      const socket = net.connect({ port, host });
      const done = (value: boolean): void => {
        clearTimeout(timer);
        socket.destroy();
        resolve(value);
      };
      const timer = setTimeout(() => done(true), timeoutMs);
      socket.once('connect', () => done(true));
      // Refused, unreachable or "no IPv6 here" all mean nobody listens on that address
      socket.once('error', () => done(false));
    });
    if (taken) return true;
  }
  return false;
}

/**
 * Try to bind a host port the way Docker would publish it (the declared address, the wildcard and loopback), and
 * make sure nothing already listens on it. A port that is in use, excluded by the OS (Windows reserves ranges) or
 * not allowed counts as not free. Other bind failures (for example an address that is not on this machine) are
 * real errors for the caller to degrade on.
 *
 * @usecase LocalInstanceIsolation
 */
// @intent Check that nothing else holds a host port on the interface the component publishes it on
export async function isPortFree(
  port: number,
  bind: string,
  timeoutMs: number = DEFAULT_PROBE_TIMEOUT_MS,
): Promise<boolean> {
  // Windows lets a loopback bind succeed while another process holds the wildcard address (and the other way
  // round), but Docker would fail to publish either way. Check the wildcard and loopback too.
  for (const host of new Set([bind, '0.0.0.0', '127.0.0.1'])) {
    if (!(await canBind(port, host, timeoutMs))) return false;
  }
  return !(await isListening(port));
}

// @intent Bind and immediately release one address; resolves false when it is taken
function canBind(port: number, bind: string, timeoutMs: number): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    const server = net.createServer();
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      finish(() => server.close(() => resolve(false)));
    }, timeoutMs);
    server.once('error', (error: NodeJS.ErrnoException) => {
      finish(() => {
        if (error.code === 'EADDRINUSE' || error.code === 'EACCES') return resolve(false);
        reject(error);
      });
    });
    server.once('listening', () => {
      finish(() => server.close(() => resolve(true)));
    });
    server.listen({ port, host: bind, exclusive: true });
  });
}

