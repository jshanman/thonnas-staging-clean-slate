import { describe, expect, it } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';

const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'thonnas-config.json'), 'utf8')) as {
  exports: Array<{ name: string; description?: string; sourceType?: string; default?: unknown; defaultByEnv?: Record<string, string> }>;
};
const exportByName = (name: string) => manifest.exports.find((entry) => entry.name === name);

describe('manifest settings that interact with the emulator selection', () => {
  it('keeps the LocalStack development default for INFRA_CDK_S3_ENDPOINT and explains why', () => {
    const entry = exportByName('INFRA_CDK_S3_ENDPOINT');
    expect(entry?.defaultByEnv?.development).toBe('http://infra-localstack:4566');
    expect(entry?.description).toMatch(/shadow a project setting/);
  });

  it('declares the selection setting with no manifest default (config resolve would shadow a project override)', () => {
    const entry = exportByName('INFRA_CDK_AWS_EMULATOR');
    expect(entry).toBeDefined();
    expect(entry?.sourceType).toBe('user-provided');
    expect(entry?.default).toBeUndefined();
    expect(entry?.defaultByEnv).toBeUndefined();
  });
});

