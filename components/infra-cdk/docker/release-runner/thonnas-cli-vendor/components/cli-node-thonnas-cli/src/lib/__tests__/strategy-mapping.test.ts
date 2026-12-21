/**
 * Strategy Mapping Tests
 */

import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import {
  readStrategyMapping,
  writeStrategyMapping,
  findResolution,
  upsertResolution,
} from '../strategy-mapping';
import { StrategyMappingFile, StrategyMappingResolution } from '../types';
import strategyMappingSchema from '../../config/schemas/strategy-mapping.schema.json';

describe('strategy-mapping', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = path.join(os.tmpdir(), `thonnas-strategy-mapping-test-${Date.now()}`);
    await fs.ensureDir(tempDir);
  });

  afterEach(async () => {
    if (await fs.pathExists(tempDir)) {
      await fs.remove(tempDir);
    }
  });

  const orders: StrategyMappingResolution = {
    strategy: 'database.transactional.document',
    consumer: 'api-nest::orders',
    purpose: 'ORDERS_PRIMARY_DOCUMENT_DB',
    resolvedTo: 'dbt-mongo',
    candidates: ['dbt-mongo', 'dbt-mongo-atlas'],
    resolvedBy: 'user',
    reasoning: 'Hot path stays on dbt-mongo for latency.',
    decidedAt: '2026-09-27T12:00:00Z',
  };

  const ordersArchive: StrategyMappingResolution = {
    ...orders,
    purpose: 'ORDERS_ARCHIVE_DOCUMENT_DB',
    resolvedTo: 'dbt-mongo-atlas',
    reasoning: 'Archive copy needs Atlas backup/retention tooling.',
    decidedAt: '2026-09-27T12:05:00Z',
  };

  describe('readStrategyMapping', () => {
    it('returns an empty mapping when the file does not exist', async () => {
      const file = await readStrategyMapping(tempDir);
      expect(file).toEqual({ schemaVersion: '1', resolutions: [] });
    });

    it('returns an empty mapping if the file is malformed rather than throwing', async () => {
      const filePath = path.join(tempDir, '.thonnas', 'strategy-mapping.json');
      await fs.ensureDir(path.dirname(filePath));
      await fs.writeFile(filePath, '{not valid json');

      const file = await readStrategyMapping(tempDir);
      expect(file).toEqual({ schemaVersion: '1', resolutions: [] });
    });
  });

  describe('write/read round-trip', () => {
    it('round-trips a resolution keyed by instance-key consumer', async () => {
      await writeStrategyMapping(tempDir, { schemaVersion: '1', resolutions: [orders] });

      const file = await readStrategyMapping(tempDir);
      const found = findResolution(file, 'api-nest::orders', 'ORDERS_PRIMARY_DOCUMENT_DB');

      expect(found).toEqual(orders);
    });

    it('does not match a bare component-type key against an aliased consumer', async () => {
      await writeStrategyMapping(tempDir, { schemaVersion: '1', resolutions: [orders] });

      const file = await readStrategyMapping(tempDir);
      const found = findResolution(file, 'api-nest', 'ORDERS_PRIMARY_DOCUMENT_DB');

      expect(found).toBeUndefined();
    });
  });

  describe('upsertResolution', () => {
    it('keeps two independent entries for the same strategy/consumer with different purposes', () => {
      let file: StrategyMappingFile = { schemaVersion: '1', resolutions: [] };
      file = upsertResolution(file, orders);
      file = upsertResolution(file, ordersArchive);

      expect(file.resolutions).toHaveLength(2);
      expect(findResolution(file, 'api-nest::orders', 'ORDERS_PRIMARY_DOCUMENT_DB')?.resolvedTo).toBe(
        'dbt-mongo',
      );
      expect(findResolution(file, 'api-nest::orders', 'ORDERS_ARCHIVE_DOCUMENT_DB')?.resolvedTo).toBe(
        'dbt-mongo-atlas',
      );
    });

    it('replaces an existing entry for the same (consumer, purpose) rather than duplicating it', () => {
      let file: StrategyMappingFile = { schemaVersion: '1', resolutions: [orders] };
      const updated: StrategyMappingResolution = { ...orders, resolvedTo: 'dbt-mongo-atlas' };

      file = upsertResolution(file, updated);

      expect(file.resolutions).toHaveLength(1);
      expect(file.resolutions[0].resolvedTo).toBe('dbt-mongo-atlas');
    });
  });

  describe('strategy-mapping.schema.json', () => {
    const ajv = addFormats(new Ajv({ allErrors: true }));
    const validate = ajv.compile(strategyMappingSchema);

    it('validates the two-purpose worked example from the design doc', () => {
      const valid = validate({ schemaVersion: '1', resolutions: [orders, ordersArchive] });
      expect(validate.errors).toBeNull();
      expect(valid).toBe(true);
    });

    it('rejects a resolution missing a required field', () => {
      const { resolvedTo, ...withoutResolvedTo } = orders;
      const valid = validate({ schemaVersion: '1', resolutions: [withoutResolvedTo] });
      expect(valid).toBe(false);
    });

    it('rejects an unknown schemaVersion', () => {
      const valid = validate({ schemaVersion: '2', resolutions: [] });
      expect(valid).toBe(false);
    });
  });
});

