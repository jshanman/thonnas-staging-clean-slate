/**
 * Preference file helper unit tests
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import {
  getGlobalPreferenceFilePath,
  getPreferenceFilePath,
  loadPreferenceFile,
  savePreferenceFile,
  getNestedFromObject,
  setNestedOnObject,
} from '../preference-file-helper';

describe('preference-file-helper', () => {
  let tmpDir: string;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pref-helper-'));
  });

  afterAll(async () => {
    await fs.remove(tmpDir).catch(() => {});
  });

  describe('getPreferenceFilePath', () => {
    it('returns project/preferences/<name>.json under project root', () => {
      expect(getPreferenceFilePath('/repo', 'thonnas-cli')).toBe(
        path.join('/repo', 'project', 'preferences', 'thonnas-cli.json'),
      );
      expect(getPreferenceFilePath('/repo', 'tm-session-lifecycle')).toBe(
        path.join('/repo', 'project', 'preferences', 'tm-session-lifecycle.json'),
      );
    });

    it('allows alphanumeric, hyphen, underscore', () => {
      expect(() => getPreferenceFilePath('/r', 'a1')).not.toThrow();
      expect(() => getPreferenceFilePath('/r', 'tm_session_lifecycle')).not.toThrow();
    });

    it('throws on invalid characters', () => {
      expect(() => getPreferenceFilePath('/r', 'tm.session')).toThrow(/Invalid --pref-file/);
      expect(() => getPreferenceFilePath('/r', '..')).toThrow(/Invalid --pref-file/);
      expect(() => getPreferenceFilePath('/r', 'a/b')).toThrow(/Invalid --pref-file/);
    });
  });

  describe('getNestedFromObject', () => {
    it('returns value at dot path', () => {
      const data = { ai: { providers: { default: 'cursor' } } };
      expect(getNestedFromObject(data, 'ai.providers.default')).toBe('cursor');
    });

    it('returns undefined for missing key', () => {
      const data = { ai: {} };
      expect(getNestedFromObject(data, 'ai.providers.missing')).toBeUndefined();
    });

    it('returns object for intermediate path', () => {
      const data = { ai: { providers: { default: 'cursor' } } };
      expect(getNestedFromObject(data, 'ai.providers')).toEqual({ default: 'cursor' });
    });
  });

  describe('setNestedOnObject', () => {
    it('sets value and creates intermediates', () => {
      const data: Record<string, unknown> = {};
      setNestedOnObject(data, 'ai.providers.module_removal', 'ollama-codellama:7b');
      expect(data).toEqual({ ai: { providers: { module_removal: 'ollama-codellama:7b' } } });
    });

    it('throws on empty path', () => {
      const data = {};
      expect(() => setNestedOnObject(data, '', 'x')).toThrow(/empty key/);
    });
  });

  describe('loadPreferenceFile / savePreferenceFile', () => {
    it('returns {} when file does not exist', async () => {
      const filePath = path.join(tmpDir, 'nonexistent.json');
      const data = await loadPreferenceFile(filePath);
      expect(data).toEqual({});
    });

    it('loads and parses existing file', async () => {
      const filePath = path.join(tmpDir, 'existing.json');
      await fs.writeFile(filePath, JSON.stringify({ mode: 'workspace' }), 'utf-8');
      const data = await loadPreferenceFile(filePath);
      expect(data).toEqual({ mode: 'workspace' });
    });

    it('creates directory and file on save', async () => {
      const filePath = path.join(tmpDir, 'subdir', 'prefs.json');
      const data = { TM_SESSION_LLM_PREFS: { model: 'claude-4' } };
      await savePreferenceFile(filePath, data);
      expect(await fs.pathExists(filePath)).toBe(true);
      const read = await fs.readJson(filePath);
      expect(read).toEqual(data);
    });
  });

  describe('getGlobalPreferenceFilePath (FEAT-017)', () => {
    it('resolves the user-level file under <globalRoot>/.thonnas/preferences', () => {
      expect(getGlobalPreferenceFilePath(path.join('h', 'home'), 'thonnas-cli')).toBe(
        path.join('h', 'home', '.thonnas', 'preferences', 'thonnas-cli.json'),
      );
    });

    it.each(['../x', 'a/b', 'a\\b', '', 'x.json', '..'])('rejects the unsafe name %j', (name) => {
      expect(() => getGlobalPreferenceFilePath('/h', name)).toThrow(/Invalid --pref-file name/);
    });
  });
});

