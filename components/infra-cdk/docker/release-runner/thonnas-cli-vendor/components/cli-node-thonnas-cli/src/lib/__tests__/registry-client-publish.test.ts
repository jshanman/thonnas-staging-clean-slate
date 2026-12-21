/**
 * Registry Client — Publish Tests
 */

import { RegistryClient, RegistryError } from '../registry-client';
import { PackageCache } from '../package-cache';
import nock from 'nock';
import * as fs from 'fs-extra';
import * as path from 'path';
import * as os from 'os';

describe('RegistryClient.publishPackage', () => {
  let client: RegistryClient;
  const registryUrl = 'https://test-registry.thonnas.io';
  let tempDir: string;
  let tarballPath: string;

  beforeAll(() => {
    nock.disableNetConnect();
  });

  afterAll(() => {
    nock.enableNetConnect();
  });

  beforeEach(() => {
    tempDir = path.join(os.tmpdir(), `thonnas-publish-test-${Date.now()}`);
    fs.ensureDirSync(tempDir);

    tarballPath = path.join(tempDir, 'api-nest-1.0.0.tgz');
    fs.writeFileSync(tarballPath, Buffer.from('fake-tarball-content'));

    client = new RegistryClient({
      registryUrl,
      authToken: 'test-jwt-token',
      timeout: 5000,
      maxRetries: 2,
    });

    nock.cleanAll();
  });

  afterEach(() => {
    nock.cleanAll();
    if (fs.pathExistsSync(tempDir)) {
      fs.removeSync(tempDir);
    }
  });

  it('should publish successfully and return structured result', async () => {
    nock(registryUrl)
      .put(/\/registry\//)
      .reply(200, { ok: true });

    const result = await client.publishPackage(
      tarballPath,
      { name: 'api-nest', version: '1.0.0', scope: 'thonnas' }
    );

    expect(result.ok).toBe(true);
    expect(result.package).toBe('@thonnas/api-nest');
    expect(result.version).toBe('1.0.0');
    expect(result.registryUrl).toContain('/registry/thonnas/api-nest');
  });

  it('should throw RegistryError with 409 on version conflict', async () => {
    nock(registryUrl)
      .put(/\/registry\//)
      .reply(409, { error: 'version exists' });

    try {
      await client.publishPackage(tarballPath, { name: 'api-nest', version: '1.0.0' });
      throw new Error('Expected RegistryError to be thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(RegistryError);
      expect((e as RegistryError).statusCode).toBe(409);
      expect((e as RegistryError).message).toContain('already exists');
    }
  });

  it('should throw RegistryError with 401 on auth failure', async () => {
    nock(registryUrl)
      .put(/\/registry\//)
      .reply(401, { error: 'unauthorized' });

    try {
      await client.publishPackage(tarballPath, { name: 'api-nest', version: '1.0.0' });
      throw new Error('Expected RegistryError to be thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(RegistryError);
      expect((e as RegistryError).statusCode).toBe(401);
      expect((e as RegistryError).message).toContain('thonnas login');
    }
  });

  it('should throw RegistryError with 502 on backend unavailable', async () => {
    nock(registryUrl)
      .put(/\/registry\//)
      .reply(502, { error: 'bad gateway' });

    try {
      await client.publishPackage(tarballPath, { name: 'api-nest', version: '1.0.0' });
    } catch (e) {
      expect(e).toBeInstanceOf(RegistryError);
      expect((e as RegistryError).statusCode).toBe(502);
      expect((e as RegistryError).message).toContain('backend unavailable');
    }
  });

  // Skipped: nock emits ECONNRESET in a way that triggers unhandled rejection when simulating retry
  it.skip('should retry on transient network errors', async () => {
    const err = new Error('ECONNRESET');
    (err as NodeJS.ErrnoException).code = 'ECONNRESET';
    nock(registryUrl)
      .put(/\/registry\//)
      .replyWithError(err)
      .put(/\/registry\//)
      .reply(200, { ok: true });

    const result = await client.publishPackage(
      tarballPath,
      { name: 'api-nest', version: '1.0.0' }
    );

    expect(result.ok).toBe(true);
  });

  it('should invoke progress callback during publish', async () => {
    nock(registryUrl)
      .put(/\/registry\//)
      .reply(200, { ok: true });

    const progressValues: number[] = [];
    await client.publishPackage(
      tarballPath,
      { name: 'api-nest', version: '1.0.0' },
      { onProgress: (p) => progressValues.push(p) }
    );

    expect(progressValues).toContain(10);
    expect(progressValues).toContain(30);
    expect(progressValues).toContain(100);
  });

  it('should throw when tarball file does not exist', async () => {
    await expect(
      client.publishPackage('/nonexistent/file.tgz', { name: 'x', version: '1.0.0' })
    ).rejects.toThrow(/Tarball not found/);
  });

  it('should throw when no auth token is set', async () => {
    const unauthClient = new RegistryClient({
      registryUrl,
      timeout: 5000,
      maxRetries: 1,
    });

    await expect(
      unauthClient.publishPackage(tarballPath, { name: 'x', version: '1.0.0' })
    ).rejects.toThrow(/Authentication required/);
  });

  it('should include Authorization header in PUT request', async () => {
    const scope = nock(registryUrl, {
      reqheaders: { Authorization: 'Bearer test-jwt-token' },
    })
      .put(/\/registry\//)
      .reply(200, { ok: true });

    await client.publishPackage(tarballPath, { name: 'api-nest', version: '1.0.0' });
    expect(scope.isDone()).toBe(true);
  });

  it('should send npm-compatible publish body structure', async () => {
    let capturedBody: any;
    nock(registryUrl)
      .put(/\/registry\//, (body: any) => {
        capturedBody = body;
        return true;
      })
      .reply(200, { ok: true });

    await client.publishPackage(tarballPath, { name: 'api-nest', version: '1.0.0', scope: 'thonnas' });

    expect(capturedBody.name).toBe('@thonnas/api-nest');
    expect(capturedBody['dist-tags']).toEqual({ latest: '1.0.0' });
    expect(capturedBody.versions['1.0.0']).toBeDefined();
    expect(capturedBody.versions['1.0.0'].name).toBe('@thonnas/api-nest');
    expect(capturedBody._attachments).toBeDefined();
    const attachment = Object.values(capturedBody._attachments)[0] as any;
    expect(attachment.content_type).toBe('application/octet-stream');
    expect(attachment.data).toBeTruthy();
  });

  it('should default scope to @thonnas when no scope provided', async () => {
    let capturedBody: any;
    nock(registryUrl)
      .put(/\/registry\//, (body: any) => {
        capturedBody = body;
        return true;
      })
      .reply(200, { ok: true });

    const result = await client.publishPackage(tarballPath, { name: 'tm-health', version: '2.0.0' });

    expect(capturedBody.name).toBe('@thonnas/tm-health');
    expect(result.package).toBe('@thonnas/tm-health');
  });
});

