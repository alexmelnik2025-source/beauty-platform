import { describe, expect, it } from 'vitest';
import { visitMoney } from '../src/checkout';
import { formatPrice } from '../src/day';
import { loyaltyMoney } from '../src/loyalty';
import { currencySign, moneyLocale } from '../src/money';
import { promoMoney } from '../src/promoCodes';
import { reportMoney } from '../src/reports';
import { saveVisitLabel } from '../src/screens/visitPrimaryAction';

const LOCALES = ['pl', 'en', 'uk', 'ru'] as const;
const plain = (text: string) => text.replace(/\s/gu, ' ');

// Owner 26.12: zloty is "zł" in every interface language, never "PLN".
describe('zloty in every language', () => {
  it('picks the Polish format for zloty only', () => {
    expect(moneyLocale('PLN', 'en-GB')).toBe('pl-PL');
    expect(moneyLocale('pln', 'ru')).toBe('pl-PL');
    expect(moneyLocale('EUR', 'en-GB')).toBe('en-GB');
    expect(moneyLocale('UAH', 'uk-UA')).toBe('uk-UA');
    expect(currencySign('PLN')).toBe('zł');
    expect(currencySign('EUR')).toBe('EUR');
  });

  it.each(LOCALES)('writes whole and fractional amounts with "zł" in %s', (locale) => {
    expect(plain(formatPrice(4500, 'PLN', locale))).toBe('45,00 zł');
    expect(plain(formatPrice(3995, 'PLN', locale))).toBe('39,95 zł');
    expect(plain(formatPrice(1234550, 'PLN', locale))).toBe('12 345,50 zł');
    // Polish writes four digits together, as the client app does.
    expect(plain(formatPrice(123450, 'PLN', locale))).toBe('1234,50 zł');
    expect(plain(reportMoney('PLN', locale)(1234550))).toBe('12 345,50 zł');
    expect(plain(reportMoney('PLN', locale)(4500))).toBe('45,00 zł');
    expect(plain(loyaltyMoney(100, 'PLN', locale))).toBe('100 zł');
    expect(plain(loyaltyMoney(12345.25, 'PLN', locale))).toBe('12 345,25 zł');
    expect(plain(visitMoney(1234550, 'PLN', locale))).toBe('12 345,50 zł');
    expect(plain(visitMoney(16000, 'PLN', locale, true))).toBe('160 zł');
    expect(plain(promoMoney(1250, 'PLN', locale))).toBe('12,50 zł');
    expect(plain(saveVisitLabel('OK', 3995, 'PLN', locale))).toBe('OK · 39,95 zł');
    expect(plain(saveVisitLabel('OK', 4000, 'PLN', locale))).toBe('OK · 40 zł');
    for (const text of [formatPrice(3995, 'PLN', locale), reportMoney('PLN', locale)(3995)])
      expect(text).not.toContain('PLN');
  });

  it('leaves other currencies in the reader’s own format', () => {
    expect(formatPrice(4500, 'EUR', 'en')).toBe('€45.00');
    expect(plain(formatPrice(4500, 'EUR', 'pl'))).toBe('45,00 €');
    expect(reportMoney('EUR', 'en')(123450)).toBe('€1,234.50');
    expect(loyaltyMoney(100, 'EUR', 'en')).toBe('€100');
    expect(plain(visitMoney(1050, 'EUR', 'en', true))).toBe('10.50 EUR');
    expect(promoMoney(123450, 'EUR', 'en')).toBe('1,234.50 EUR');
  });
});
