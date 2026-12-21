/**
 * The one refusal of a gated-off path (FEAT-005 AC-9.4, AC-15.1, AC-15.2): code `feature_unavailable`, the feature key and, when a set is
 * refused as a whole, the gated package. Exit code 1, printed once, never a payment-style message.
 *
 * @usecase MonetizationFeatureGate@1.0.0
 */

import { ThonnasError } from '../errors';
import { FEATURE_MESSAGES, GENERIC_UNAVAILABLE_MESSAGE } from './messages';
import { isMonetizationFeature, type MonetizationFeature } from './decisions';

export const FEATURE_UNAVAILABLE_CODE = 'feature_unavailable';

export class FeatureUnavailableError extends ThonnasError {
  readonly code = FEATURE_UNAVAILABLE_CODE;

  constructor(
    public readonly feature: MonetizationFeature | undefined,
    public readonly packageId?: string,
    serverMessage?: string,
    /** True when the marketplace refused (the CLI's own copy of the gates was stale), false when the CLI decided from what it holds (AC-9.10). */
    public readonly fromServer: boolean = false,
  ) {
    const text = serverMessage ?? (packageId ? `${packageId}: ${feature ? FEATURE_MESSAGES[feature] : GENERIC_UNAVAILABLE_MESSAGE}` : feature ? FEATURE_MESSAGES[feature] : GENERIC_UNAVAILABLE_MESSAGE);
    super(`[${FEATURE_UNAVAILABLE_CODE}] ${text}`, 1);
  }

  // The extra fields of the shared `--json` error block (`{ ok:false, error, code, ...extra }`)
  // @intent Give the machine-readable fields of the refusal
  get jsonPayload(): Record<string, unknown> {
    return { reason: FEATURE_UNAVAILABLE_CODE, ...(this.feature ? { feature: this.feature } : {}), ...(this.packageId ? { packageId: this.packageId } : {}) };
  }
}

// 403 with `error.code`, `error.details`; the server message wins and an unknown feature key is dropped
// @intent Read the server's feature_unavailable refusal, or null
export function featureUnavailableFromServer(status: number, body: unknown): FeatureUnavailableError | null {
  const error = (body as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null | undefined)?.error;
  if (status !== 403 || error?.code !== FEATURE_UNAVAILABLE_CODE) return null;
  const d = (error.details && typeof error.details === 'object' ? error.details : {}) as Record<string, unknown>;
  const feature = isMonetizationFeature(d.feature) ? d.feature : undefined;
  const packageId = typeof d.packageId === 'string' && d.packageId.length > 0 ? d.packageId : undefined;
  const message = typeof error.message === 'string' && error.message.length > 0 ? error.message : undefined;
  return new FeatureUnavailableError(feature, packageId, message, true);
}

