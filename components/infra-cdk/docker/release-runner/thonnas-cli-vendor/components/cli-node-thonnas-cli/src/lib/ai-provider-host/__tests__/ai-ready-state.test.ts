import * as os from 'os';
import * as fs from 'fs-extra';
import * as path from 'path';
import {
  THONNAS_AI_READY_SCHEMA,
  AiReadyState,
  aiReadySentinelPath,
  isAiReady,
  readAiReady,
  writeAiReady,
} from '../ai-ready';

const FIXTURES = path.join(__dirname, '..', '..', '__tests__', 'fixtures', 'ai-provider-host');
const PUBLISHED_SCHEMA = path.join(
  __dirname,
  '..',
  '..',
  '..',
  'config',
  'schemas',
  'thonnas-ai-ready.schema.json',
);

describe('ai-ready sentinel', () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-ai-ready-'));
  });

  afterEach(() => {
    fs.removeSync(tmpRoot);
  });

  it('round-trips write → read', async () => {
    const state: AiReadyState = {
      provider: 'ai-provider-ollama',
      version: '0.1.0',
      ready_at: '2026-06-28T05:00:00Z',
    };
    await writeAiReady(tmpRoot, state);
    expect(fs.pathExistsSync(aiReadySentinelPath(tmpRoot))).toBe(true);
    expect(readAiReady(tmpRoot)).toEqual(state);
    expect(isAiReady(tmpRoot)).toBe(true);
  });

  it('reads a valid fixture sentinel', () => {
    const state = readAiReady(path.join(FIXTURES, 'ai-ready-valid'));
    expect(state?.provider).toBe('ai-provider-ollama');
    expect(isAiReady(path.join(FIXTURES, 'ai-ready-valid'))).toBe(true);
  });

  it('returns null (not ready) when the sentinel is missing', () => {
    expect(readAiReady(tmpRoot)).toBeNull();
    expect(isAiReady(tmpRoot)).toBe(false);
  });

  it('returns null when the sentinel is schema-invalid (missing provider)', () => {
    const root = path.join(FIXTURES, 'ai-ready-missing-provider');
    expect(readAiReady(root)).toBeNull();
    expect(isAiReady(root)).toBe(false);
  });

  it('returns null (no throw) when the sentinel is corrupt JSON', () => {
    const root = path.join(FIXTURES, 'ai-ready-corrupt');
    expect(() => readAiReady(root)).not.toThrow();
    expect(readAiReady(root)).toBeNull();
  });

  it('keeps the inline runtime schema in lockstep with the published JSON schema', () => {
    const published = JSON.parse(fs.readFileSync(PUBLISHED_SCHEMA, 'utf-8'));
    expect(published).toEqual(THONNAS_AI_READY_SCHEMA);
  });
});

