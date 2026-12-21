import { describe, expect, it } from '@jest/globals';
import path from 'node:path';
import {
  validateConfigFile,
  validateSecretsFile,
  validateInfraFile,
  validateAllInfraFiles,
  validateEventsFile,
} from './validator';

const fixturesDir = path.resolve(__dirname, '__fixtures__');

describe('metadata validators', () => {
  it('validates a correct thonnas-config file', async () => {
    // @intent Ensure happy path metadata passes schema validation
    await expect(
      validateConfigFile(path.join(fixturesDir, 'valid-config.json')),
    ).resolves.toBeUndefined();
  });

  it('fails validation for malformed config metadata', async () => {
    // @intent Confirm validator surfaces schema errors
    await expect(
      validateConfigFile(path.join(fixturesDir, 'invalid-config.json')),
    ).rejects.toThrow(/Config metadata invalid/);
  });

  it('rejects provider objects that set both key and keyPattern', async () => {
    await expect(
      validateConfigFile(path.join(fixturesDir, 'invalid-provider-key-and-keypattern.json')),
    ).rejects.toThrow(/Config metadata invalid/);
  });

  it('validates a correct thonnas-secrets file', async () => {
    // @intent Ensure secrets schema accepts valid entries
    await expect(
      validateSecretsFile(path.join(fixturesDir, 'valid-secrets.json')),
    ).resolves.toBeUndefined();
  });

  it('fails validation for malformed secrets metadata', async () => {
    // @intent Confirm secrets validator surfaces schema errors
    await expect(
      validateSecretsFile(path.join(fixturesDir, 'invalid-secrets.json')),
    ).rejects.toThrow(/Secrets metadata invalid/);
  });

  it('validates a correct thonnas-infra file', async () => {
    await expect(
      validateInfraFile(path.join(fixturesDir, 'valid-infra.json')),
    ).resolves.toBeUndefined();
  });

  it('fails validation for malformed infra metadata', async () => {
    await expect(
      validateInfraFile(path.join(fixturesDir, 'invalid-infra.json')),
    ).rejects.toThrow(/Infra metadata invalid/);
  });

  it('validateAllInfraFiles passes when all files are valid', async () => {
    await expect(
      validateAllInfraFiles([path.join(fixturesDir, 'valid-infra.json')], {
        baseDir: fixturesDir,
      }),
    ).resolves.toBeUndefined();
  });

  it('validateAllInfraFiles throws with file path and schema errors when invalid', async () => {
    await expect(
      validateAllInfraFiles([path.join(fixturesDir, 'invalid-infra.json')], {
        baseDir: fixturesDir,
      }),
    ).rejects.toThrow(/invalid-infra\.json/);
    await expect(
      validateAllInfraFiles([path.join(fixturesDir, 'invalid-infra.json')], {
        baseDir: fixturesDir,
      }),
    ).rejects.toThrow(/One or more thonnas-infra.json files are invalid/);
  });

  it('validates a correct thonnas-events file', async () => {
    await expect(
      validateEventsFile(path.join(fixturesDir, 'valid-events.json')),
    ).resolves.toMatchObject({ publishes: ['user.registered'] });
  });

  it('fails validation for malformed events metadata', async () => {
    await expect(
      validateEventsFile(path.join(fixturesDir, 'invalid-events.json')),
    ).rejects.toThrow(/Events metadata invalid/);
  });
});


