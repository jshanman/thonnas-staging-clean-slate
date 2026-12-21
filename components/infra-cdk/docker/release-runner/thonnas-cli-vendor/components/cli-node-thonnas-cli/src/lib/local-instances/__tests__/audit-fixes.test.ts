/**
 * Regression tests for the FEAT-016 phase 4 audit of hardcoded host ports (findings F-1 and F-6)
 */
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { Logger } from '../../logger';
import { runStatusHook } from '../hooks';
import { discoverLocalInstanceComponents, resetManifestWarnings } from '../manifest';
import { isPortFree } from '../port-probe';
import { resetAllocationWarnings, resolveInstance } from '../resolve';

jest.mock('../hooks');
jest.mock('../port-probe');
jest.mock('../manifest', () => ({
  ...jest.requireActual('../manifest'),
  discoverLocalInstanceComponents: jest.fn(),
}));

const mockedHook = runStatusHook as unknown as jest.Mock;
const mockedProbe = isPortFree as unknown as jest.Mock;
const mockedDiscover = discoverLocalInstanceComponents as unknown as jest.Mock;

describe('F-1: the local registry compose has no literal host port', () => {
  const composeFile = path.resolve(__dirname, '..', '..', '..', '..', 'docker-compose.registry.yml');

  it('publishes its port through REGISTRY_HOST_PORT with the old default', () => {
    const text = fs.readFileSync(composeFile, 'utf8');
    const ports = text
      .split(/\r?\n/)
      .filter((l) => /^\s*-\s*"/.test(l) && /:\d+"/.test(l))
      .map((l) => l.trim());
    expect(ports).toContain('- "${REGISTRY_HOST_PORT:-3003}:3003"');
  });

  it('has no ports entry whose host side is a bare number', () => {
    const text = fs.readFileSync(composeFile, 'utf8');
    const literal = text.split(/\r?\n/).filter((l) => /^\s*-\s*"\d+:\d+"/.test(l));
    expect(literal).toEqual([]);
  });
});

describe('F-6: the clash warning names the component that publishes the port', () => {
  let base: string;
  let warn: jest.SpyInstance;

  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-audit-'));
    const manifest = path.join(base, 'host-ports.json');
    await fs.writeJson(manifest, {
      schema_version: 1,
      ports: [
        { key: 'WEB_PORT', default: 8080 },
        { key: 'LITERAL_API_NEST_5432', default: 5432, label: 'api-nest', remappable: false },
      ],
    });
    mockedHook.mockReset().mockResolvedValue('free');
    mockedProbe.mockReset().mockResolvedValue(true);
    mockedDiscover.mockReset().mockResolvedValue([{ componentKey: 'infra-docker', path: base, portManifest: manifest }]);
    resetManifestWarnings();
    resetAllocationWarnings();
    jest.spyOn(Logger, 'info').mockImplementation(() => undefined);
    warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.remove(base);
  });

  it('uses the label of the manifest entry, not the component that owns the manifest', async () => {
    const home = path.join(base, 'home');
    const opts = { mode: 'allocate' as const, home, env: {} as NodeJS.ProcessEnv, projectName: 'demo' };
    const first = path.join(base, 'a');
    const second = path.join(base, 'b');
    await fs.ensureDir(first);
    await fs.ensureDir(second);
    await resolveInstance(first, opts);
    await resolveInstance(second, opts);
    const message = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(message).toContain('api-nest publishes host port 5432');
    expect(message).not.toContain('infra-docker publishes host port');
  });
});

