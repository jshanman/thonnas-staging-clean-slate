// @usecase Checkout@1.0.0
// @intent Convert a major-unit price to minor units without a commerce engine: the exponent of a currency comes from the runtime's ISO 4217 data.

/** The number of minor-unit digits of a currency (2 for USD, 0 for JPY); 2 when the runtime does not know the code. */
export function currencyExponent(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: currency.toUpperCase() }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export function majorToMinor(amountMajor: number, currency: string): number {
  return Math.round(Number(amountMajor) * 10 ** currencyExponent(currency));
}

