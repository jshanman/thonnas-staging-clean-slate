// @intent FEAT-016 phase 4: local external endpoints carry the checkout's reverse proxy port (development and local only)
import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localInstancePort, localProxyPort, withInstancePort, withProxyPort } from '../scripts/lib/local-proxy-port.js';

const here = path.dirname(fileURLToPath(import.meta.url));

describe('localProxyPort', () => {
  it('returns the port for development and local when it is not the default', () => {
    assert.strictEqual(localProxyPort('development', { REVERSE_PROXY_HOST_PORT: '20001' }), 20001);
    assert.strictEqual(localProxyPort('local', { REVERSE_PROXY_HOST_PORT: ' 8080 ' }), 8080);
  });

  it('is null for deployed environments, whatever the variable says', () => {
    for (const env of ['beta', 'staging', 'production', 'prod', 'Development', '']) {
      assert.strictEqual(localProxyPort(env, { REVERSE_PROXY_HOST_PORT: '20001' }), null, env);
    }
  });

  it('is null when the variable is unset, empty, the default or invalid', () => {
    for (const value of [undefined, '', '80', 'abc', '0', '70000', '12x', '-5']) {
      assert.strictEqual(localProxyPort('development', { REVERSE_PROXY_HOST_PORT: value }), null, String(value));
    }
  });
});

describe('withProxyPort', () => {
  it('adds the proxy port to an http endpoint on *.localhost with no port or port 80', () => {
    assert.deepStrictEqual(withProxyPort({ protocol: 'http', host: 'api.localhost' }, 20001), {
      protocol: 'http',
      host: 'api.localhost',
      port: 20001,
    });
    assert.deepStrictEqual(withProxyPort({ host: 'e2eports-web.localhost', port: 80 }, 20001), {
      host: 'e2eports-web.localhost',
      port: 20001,
    });
    assert.strictEqual(withProxyPort({ protocol: 'http', host: 'localhost' }, 8080)?.port, 8080);
  });

  it('leaves the endpoint alone without a proxy port', () => {
    const endpoint = { protocol: 'http', host: 'api.localhost' };
    assert.strictEqual(withProxyPort(endpoint, null), endpoint);
  });

  it('leaves https endpoints, other hosts, explicit ports and prebuilt urls alone', () => {
    for (const endpoint of [
      { protocol: 'https', host: 'api.localhost' },
      { protocol: 'http', host: 'api.example.com' },
      { protocol: 'http', host: 'api.localhost', port: 3000 },
      { protocol: 'http', host: 'api.localhost', url: 'http://api.localhost/x' },
      { protocol: 'http' },
    ]) {
      assert.deepStrictEqual(withProxyPort(endpoint, 20001), endpoint);
    }
  });

  it('does not match a host that merely contains the word localhost', () => {
    const endpoint = { protocol: 'http', host: 'localhost.example.com' };
    assert.deepStrictEqual(withProxyPort(endpoint, 20001), endpoint);
  });

  it('also matches the local root domain and its subdomains when one is given', () => {
    assert.strictEqual(withProxyPort({ protocol: 'http', host: 'api.dev.test' }, 20001, 'dev.test')?.port, 20001);
    assert.strictEqual(withProxyPort({ protocol: 'http', host: 'dev.test' }, 20001, 'dev.test')?.port, 20001);
    const other = { protocol: 'http', host: 'api.notdev.test' };
    assert.deepStrictEqual(withProxyPort(other, 20001, 'dev.test'), other);
    const none = { protocol: 'http', host: 'api.dev.test' };
    assert.deepStrictEqual(withProxyPort(none, 20001), none);
  });

  it('returns undefined for a missing endpoint', () => {
    assert.strictEqual(withProxyPort(undefined, 20001), undefined);
  });
});

describe('generate-endpoints.ts', () => {
  it('applies the helper to the external endpoint set only', () => {
    const text = fs.readFileSync(path.resolve(here, '..', 'scripts', 'generate-endpoints.ts'), 'utf8');
    assert.match(text, /localProxyPort\(ENV, process\.env\)/);
    assert.match(text, /external: materializeSet\(\s*endpoints\.external,\s*component,\s*localProxyPort/);
    assert.match(text, /internal: materializeSet\(endpoints\.internal, component\)/);
  });
});

describe('instance port', () => {
  it('moves a local endpoint on the declared port to the published one', () => {
    const port = localInstancePort('development', 'api-nest', { API_NEST_APP_PORT: '20075' });
    assert.strictEqual(port, 20075);
    assert.strictEqual(withInstancePort({ host: 'localhost', port: 3000 }, 3000, port)?.port, 20075);
    assert.strictEqual(localInstancePort('development', 'web-angular', { WEB_ANGULAR_HOST_PORT: '20085' }), 20085);
  });

  it('leaves deployed environments, other hosts and other ports alone', () => {
    assert.strictEqual(localInstancePort('beta', 'api-nest', { API_NEST_APP_PORT: '20075' }), null);
    for (const endpoint of [{ host: 'api.example.com', port: 3000 }, { host: 'localhost', port: 9229 }]) {
      assert.deepStrictEqual(withInstancePort(endpoint, 3000, 20075), endpoint);
    }
  });
});

