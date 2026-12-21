/**
 * Registry tarball refusals, checked against registry-refusal.contract.json (T-2.71, T-2.74).
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import contract from '../../../../test/fixtures/contracts/registry-refusal.contract.json';
import {
  PAYMENT_PENDING_EXIT_CODE,
  RegistryRefusalError,
  decodeJsonBody,
  parseRegistryRefusal,
} from '../registry-refusal';

const SAMPLE: Record<string, unknown> = {
  packageId: '@vendor/paid-pkg',
  planId: '6b2e00000000000000000001',
  checkoutUrl: 'https://checkout.example.test/pay',
  amountMinor: 1200,
  currency: 'USD',
};
const body = (code: string, fields: string[]) => ({
  error: {
    code,
    message: 'human text',
    details: {
      ...Object.fromEntries(fields.map((f) => [f, SAMPLE[f]])),
      timestamp: '2026-11-05T00:00:00.000Z',
      path: '/registry/vendor/paid-pkg/-/paid-pkg-1.0.0.tgz',
      method: 'GET',
    },
  },
});

describe('registry refusals follow the contract fixture', () => {
  const entries = Object.entries(contract.refusals) as Array<[string, { status: number; details: string[] }]>;

  it('covers all nine contract codes', () => {
    expect(entries.map(([c]) => c).sort()).toEqual([
      'authentication_required', 'gate_unavailable', 'license_required', 'payment_confirming',
      'payment_pending', 'project_not_found', 'project_required', 'purchases_unavailable', 'subscription_lapsed',
    ]);
  });

  it.each(entries)('%s -> typed refusal at its contract status, reading only error.code and error.details', (code, spec) => {
    const refusal = parseRegistryRefusal(spec.status, body(code, spec.details));
    expect(refusal).toMatchObject({ code, status: spec.status });
    for (const field of spec.details) expect((refusal as unknown as Record<string, unknown>)[field]).toEqual(SAMPLE[field]);
    expect(Object.keys(refusal as object)).not.toContain('timestamp');
  });

  it.each(entries)('%s exits 3 only for payment pending / confirming, otherwise 1', (code, spec) => {
    const error = new RegistryRefusalError(parseRegistryRefusal(spec.status, body(code, spec.details))!);
    expect(error.exitCode).toBe(code === 'payment_pending' || code === 'payment_confirming' ? PAYMENT_PENDING_EXIT_CODE : 1);
    expect(error.message).toContain(`[${code}]`);
  });

  it('prints the payment link for payment_pending', () => {
    const spec = contract.refusals.payment_pending;
    const error = new RegistryRefusalError(parseRegistryRefusal(spec.status, body('payment_pending', spec.details))!);
    expect(error.message).toContain(SAMPLE.checkoutUrl as string);
    expect(error.checkoutUrl).toBe(SAMPLE.checkoutUrl);
  });

  it('a code at the wrong status, an unknown code or a foreign body is not a refusal', () => {
    expect(parseRegistryRefusal(404, body('payment_pending', []))).toBeNull();
    expect(parseRegistryRefusal(402, body('something_else', []))).toBeNull();
    expect(parseRegistryRefusal(402, { message: 'plain' })).toBeNull();
    expect(parseRegistryRefusal(402, undefined)).toBeNull();
  });

  it('decodes a JSON body delivered as a Buffer, ArrayBuffer or string', () => {
    const json = JSON.stringify({ error: { code: 'gate_unavailable' } });
    const buf = Buffer.from(json);
    expect(decodeJsonBody(buf)).toEqual({ error: { code: 'gate_unavailable' } });
    expect(decodeJsonBody(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))).toEqual({ error: { code: 'gate_unavailable' } });
    expect(decodeJsonBody(json)).toEqual({ error: { code: 'gate_unavailable' } });
    expect(decodeJsonBody(Buffer.from('not json'))).toBeUndefined();
  });
});

