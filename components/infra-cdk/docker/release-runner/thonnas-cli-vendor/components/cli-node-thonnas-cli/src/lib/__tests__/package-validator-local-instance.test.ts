import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { PackageValidator } from '../package-validator';

const RULE = 'local-instance-declaration';

describe('PackageValidator rule: local-instance-declaration', () => {
  let dir: string;
  const validator = new PackageValidator();

  async function writePackage(localInstance?: unknown): Promise<void> {
    const thonnas: Record<string, unknown> = { package_type: 'component' };
    if (localInstance !== undefined) thonnas.local_instance = localInstance;
    await fs.writeJson(path.join(dir, 'thonnas-package.json'), { name: 'x', version: '1.0.0', thonnas });
  }

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thonnas-li-rule-'));
  });

  afterEach(async () => {
    await fs.remove(dir);
  });

  it('passes when the component does not declare the contract', async () => {
    await writePackage();
    expect((await validator.runRule(RULE, dir)).valid).toBe(true);
  });

  it('passes for a well formed declaration with an existing hook and a not-yet-generated manifest', async () => {
    await fs.outputFile(path.join(dir, 'scripts', 'instance-status.sh'), '#!/usr/bin/env bash\n');
    await writePackage({
      status_hook: 'scripts/instance-status.sh',
      port_manifest: 'generated/host-ports.json',
      footprint_mb: 1024,
    });
    expect((await validator.runRule(RULE, dir)).valid).toBe(true);
  });

  it('fails when the status hook does not exist', async () => {
    await writePackage({ status_hook: 'scripts/missing.sh' });
    const result = await validator.runRule(RULE, dir);
    expect(result.valid).toBe(false);
    expect(result.errors[0].message).toMatch(/status_hook does not exist/);
  });

  it.each(['/etc/hook.sh', 'C:\\hook.sh', '../outside.sh', 'a/../../b.sh'])('rejects non-relative path %p', async (bad) => {
    await writePackage({ port_manifest: bad });
    const result = await validator.runRule(RULE, dir);
    expect(result.valid).toBe(false);
    expect(result.errors[0].message).toMatch(/relative path inside the component/);
  });

  it('rejects non-string and blank values', async () => {
    await writePackage({ status_hook: 5, port_manifest: '  ' });
    const result = await validator.runRule(RULE, dir);
    expect(result.errors).toHaveLength(2);
  });

  it('rejects a non-positive footprint', async () => {
    await writePackage({ footprint_mb: 0 });
    expect((await validator.runRule(RULE, dir)).errors[0].message).toMatch(/footprint_mb/);
  });

  it('rejects a declaration that is not an object', async () => {
    await writePackage('yes');
    expect((await validator.runRule(RULE, dir)).errors[0].message).toMatch(/must be an object/);
  });

  it('leaves a missing package file to the thonnas-package-json rule', async () => {
    expect((await validator.runRule(RULE, dir)).valid).toBe(true);
  });
});

