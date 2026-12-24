/**
 * Amount formatting with the currency exponent (T-2.75, AC-61.2).
 *
 * @usecase Project@1.0.0
 * @action purchase
 */

import { currencyExponent, formatMinor } from '../format-money';

describe('formatMinor', () => {
  it('uses two decimals for USD and EUR', () => {
    expect(formatMinor(1200, 'USD')).toBe('12.00 USD');
    expect(formatMinor(5, 'EUR')).toBe('0.05 EUR');
  });

  it('uses no decimals for zero-decimal currencies such as JPY', () => {
    expect(currencyExponent('JPY')).toBe(0);
    expect(formatMinor(1500, 'JPY')).toBe('1500 JPY');
  });

  it('uses three decimals for KWD', () => {
    expect(currencyExponent('KWD')).toBe(3);
    expect(formatMinor(12345, 'KWD')).toBe('12.345 KWD');
  });

  it('falls back to two decimals for an unknown currency code', () => {
    expect(currencyExponent('not-a-code')).toBe(2);
    expect(formatMinor(250, 'not-a-code')).toBe('2.50 not-a-code');
  });
});

