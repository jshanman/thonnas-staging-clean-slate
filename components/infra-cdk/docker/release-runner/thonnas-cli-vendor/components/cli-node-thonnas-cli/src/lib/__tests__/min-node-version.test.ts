/// <reference types="jest" />
import * as fs from 'fs-extra';
import * as path from 'path';
import {
  MIN_NODE_DOCTOR_FIX,
  MIN_NODE_ENGINES_RANGE,
  MIN_NODE_MAJOR,
  MIN_NODE_VERSION,
} from '../min-node-version';

describe('min-node-version', () => {
  it('matches thonnas-package.json engines and doctor fix metadata', async () => {
    const pkgPath = path.join(__dirname, '..', '..', '..', 'thonnas-package.json');
    const pkg = await fs.readJson(pkgPath);

    expect(MIN_NODE_VERSION).toBe('22.22.2');
    expect(MIN_NODE_MAJOR).toBe(22);
    expect(MIN_NODE_ENGINES_RANGE).toBe('>=22.22.2');
    expect(pkg.engines?.node).toBe(MIN_NODE_ENGINES_RANGE);
    expect(pkg.thonnas?.doctor?.fixes?.node).toBe(MIN_NODE_DOCTOR_FIX);
  });
});

