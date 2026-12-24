// @usecase PackageRegistryAccess@1.0.0
// @intent The registry URL used by login, publish and project link: the environment and the project's .env.{env} win over project/preferences, so a project can point its CLI at a local marketplace.
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { resolveRegistryUrlForPublish } from '../package-source-config';

describe('resolveRegistryUrlForPublish (used by thonnas login)', () => {
  let dir: string;
  const saved = { a: process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL, b: process.env.THONNAS_REGISTRY_URL, c: process.env.THONNAS_ENV };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-url-'));
    fs.mkdirSync(path.join(dir, '.thonnas'));
    fs.mkdirSync(path.join(dir, 'project', 'preferences'), { recursive: true });
    fs.writeJsonSync(path.join(dir, 'project', 'preferences', 'thonnas-cli.json'), { registry_url: 'http://hosted.example.test' });
    delete process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL;
    delete process.env.THONNAS_REGISTRY_URL;
    delete process.env.THONNAS_ENV;
  });
  afterEach(() => {
    for (const [k, v] of [['CLI_NODE_THONNAS_CLI_REGISTRY_URL', saved.a], ['THONNAS_REGISTRY_URL', saved.b], ['THONNAS_ENV', saved.c]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.removeSync(dir);
  });

  it('uses the project preference when nothing overrides it', () => {
    expect(resolveRegistryUrlForPublish({ cwd: dir })).toBe('http://hosted.example.test');
  });

  it('prefers the project .env.development over the preference', () => {
    fs.writeFileSync(path.join(dir, '.env.development'), 'CLI_NODE_THONNAS_CLI_REGISTRY_URL=http://127.0.0.1:3051\n');
    expect(resolveRegistryUrlForPublish({ cwd: dir })).toBe('http://127.0.0.1:3051');
  });

  it('prefers the process environment over the .env file', () => {
    fs.writeFileSync(path.join(dir, '.env.development'), 'CLI_NODE_THONNAS_CLI_REGISTRY_URL=http://127.0.0.1:3051\n');
    process.env.CLI_NODE_THONNAS_CLI_REGISTRY_URL = 'http://other.example.test:1';
    expect(resolveRegistryUrlForPublish({ cwd: dir })).toBe('http://other.example.test:1');
  });
});

