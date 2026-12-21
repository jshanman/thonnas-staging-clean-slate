/**
 * Money formatting for the paid-install output. Amounts travel as integers in the currency's
 * minor unit; the number of minor-unit digits (the exponent) differs per currency: 2 for USD,
 * 0 for JPY, 3 for KWD. The exponent comes from `Intl.NumberFormat` so no table is kept here.
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

const DEFAULT_EXPONENT = 2;

// @intent Read the minor-unit digits of a currency from Intl; fall back to 2 for an unknown code
export function currencyExponent(currency: string): number {
  try {
    const digits = new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
    return typeof digits === 'number' ? digits : DEFAULT_EXPONENT;
  } catch {
    return DEFAULT_EXPONENT;
  }
}

// @intent Format a minor-unit amount as "12.00 USD", "1200 JPY" or "1.234 KWD"
export function formatMinor(amountMinor: number, currency: string): string {
  const exponent = currencyExponent(currency);
  const major = amountMinor / 10 ** exponent;
  const text = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
    useGrouping: false,
  }).format(major);
  return `${text} ${currency}`;
}

