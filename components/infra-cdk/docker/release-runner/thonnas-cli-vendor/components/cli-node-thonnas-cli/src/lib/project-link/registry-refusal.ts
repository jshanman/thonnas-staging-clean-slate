/**
 * Typed refusals of a gated registry tarball (`registry-refusal.contract.json`). The registry
 * answers `{ error: { code, message, details } }`; only `error.code` and `error.details` are read
 * (details also carries timestamp, path and method, which are ignored).
 *
 * Exit codes: payment_pending / payment_confirming -> 3 (pay or wait, then re-run), every other
 * refusal -> 1.
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import { ThonnasError } from '../errors';
import { formatMinor } from './format-money';

export const PAYMENT_PENDING_EXIT_CODE = 3;

export type RegistryRefusalCode =
  | 'authentication_required'
  | 'project_required'
  | 'project_not_found'
  | 'license_required'
  | 'payment_pending'
  | 'payment_confirming'
  | 'purchases_unavailable'
  | 'subscription_lapsed'
  | 'gate_unavailable';

export interface RegistryRefusal {
  code: RegistryRefusalCode;
  status: number;
  packageId?: string;
  planId?: string;
  checkoutUrl?: string;
  amountMinor?: number;
  currency?: string;
}

/** HTTP status each refusal code is served with, per the contract. */
const REFUSAL_STATUS: Record<RegistryRefusalCode, number> = {
  authentication_required: 401,
  project_required: 402,
  project_not_found: 404,
  license_required: 402,
  payment_pending: 402,
  payment_confirming: 402,
  purchases_unavailable: 402,
  subscription_lapsed: 402,
  gate_unavailable: 503,
};

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

// @intent Read a refusal from error.code and error.details only; anything else is not a gate refusal
export function parseRegistryRefusal(status: number, body: unknown): RegistryRefusal | null {
  const error = (body as { error?: { code?: unknown; details?: unknown } } | null | undefined)?.error;
  const code = error?.code;
  if (typeof code !== 'string' || !(code in REFUSAL_STATUS)) return null;
  const known = code as RegistryRefusalCode;
  if (REFUSAL_STATUS[known] !== status) return null;
  const d = (error?.details && typeof error.details === 'object' ? error.details : {}) as Record<string, unknown>;
  return {
    code: known,
    status,
    packageId: str(d.packageId),
    planId: str(d.planId),
    checkoutUrl: str(d.checkoutUrl),
    amountMinor: num(d.amountMinor),
    currency: str(d.currency),
  };
}

// @intent Decode a response body that may be JSON text, a Buffer or an ArrayBuffer (tarball requests)
export function decodeJsonBody(data: unknown): unknown {
  try {
    if (data instanceof ArrayBuffer) return JSON.parse(Buffer.from(data).toString('utf8'));
    if (Buffer.isBuffer(data)) return JSON.parse(data.toString('utf8'));
    if (typeof data === 'string') return JSON.parse(data);
    return data;
  } catch {
    return undefined;
  }
}

export function refusalExitCode(refusal: RegistryRefusal): number {
  return refusal.code === 'payment_pending' || refusal.code === 'payment_confirming' ? PAYMENT_PENDING_EXIT_CODE : 1;
}

// @intent One clear sentence per refusal, with the machine-readable code and the link when present
export function describeRefusal(refusal: RegistryRefusal, fallbackPackageId?: string): string {
  const pkg = refusal.packageId ?? fallbackPackageId ?? 'this package';
  const amount =
    refusal.amountMinor !== undefined && refusal.currency ? ` (${formatMinor(refusal.amountMinor, refusal.currency)})` : '';
  const tag = `[${refusal.code}]`;
  switch (refusal.code) {
    case 'authentication_required':
      return `${tag} The registry requires you to be logged in to download ${pkg}. Run \`thonnas login\`, then re-run \`thonnas install\`.`;
    case 'project_required':
      return `${tag} ${pkg} is a paid package and the marketplace was not told which project installs it. Sign in with \`thonnas login\` and re-run \`thonnas install\` from the project folder.`;
    case 'project_not_found':
      return `${tag} This project was not found in your marketplace account (the remembered project may belong to another login). Run \`thonnas project link\` to look it up again, then re-run.`;
    case 'license_required':
      return `${tag} ${pkg}${amount} is not licensed for this project. Re-run \`thonnas install\` to order it.`;
    case 'payment_pending':
      return refusal.checkoutUrl
        ? `${tag} Payment is pending for ${pkg}${amount}. Pay at ${refusal.checkoutUrl}, then re-run \`thonnas install\`.`
        : `${tag} Payment is pending for ${pkg}${amount}. Re-run \`thonnas install\` for the payment link.`;
    case 'payment_confirming':
      return `${tag} Payment for ${pkg}${amount} is being confirmed. Wait a moment, then re-run \`thonnas install\`.`;
    case 'purchases_unavailable':
      return `${tag} Purchases are not available on this marketplace right now, so ${pkg}${amount} cannot be paid for. Try again later.`;
    case 'subscription_lapsed':
      return `${tag} The subscription for ${pkg} has ended, so this project no longer has a license (files already requested may still arrive for up to a minute after it ends). Run \`thonnas install ${pkg}\` to subscribe again.`;
    case 'gate_unavailable':
      return `${tag} The registry could not check the license for ${pkg} right now. Nothing was installed; try again in a moment.`;
  }
}

// @intent A gated tarball refusal reaches the shared handler with its exit code (3 pending, 1 other)
export class RegistryRefusalError extends ThonnasError {
  constructor(
    public readonly refusal: RegistryRefusal,
    packageId?: string,
  ) {
    super(describeRefusal(refusal, packageId), refusalExitCode(refusal));
  }

  get checkoutUrl(): string | undefined {
    return this.refusal.checkoutUrl;
  }
}

