/**
 * Currencies a salon can price its services in (launch task L5: EU, the CIS, Albania, Turkey).
 * ISO 4217 codes. Every amount in the API is in hundredths of the salon's currency
 * (the fields are still called `…Grosze`): 50.00 PLN = 5000, 50.00 EUR = 5000, 500 TRY = 50000.
 */
export const CURRENCIES = [
  'PLN',
  'EUR',
  'CZK',
  'HUF',
  'RON',
  'SEK',
  'DKK',
  'NOK',
  'CHF',
  'GBP',
  'ALL',
  'TRY',
  'MKD',
  'RSD',
  'BAM',
  'MDL',
  'UAH',
  'GEL',
  'AMD',
  'AZN',
  'KZT',
  'KGS',
  'UZS',
  'TJS',
  'TMT',
  'BYN',
  'RUB',
  'USD',
] as const;

export type Currency = (typeof CURRENCIES)[number];

export const DEFAULT_CURRENCY: Currency = 'PLN';

const isZloty = (currency: string) => currency.toUpperCase() === 'PLN';

/**
 * "45,00 zł", "€45.00": an amount in hundredths of the currency, in the reader's language.
 * Owner 26.12: zloty reads "1 234,50 zł" in every language, never "PLN", so it is always
 * written the Polish way; other currencies keep the reader's own format.
 */
export function formatMoney(hundredths: number, currency: string, localeTag: string): string {
  // A bare "pt" is Brazilian to Intl ("€ 45,00"); our Portuguese is European ("45,00 €").
  // Dollars belong to a salon in the USA, where "US$20.00" and "20,00 US$" are not written.
  const reader =
    localeTag === 'pt'
      ? 'pt-PT'
      : currency === 'USD' && /^(en|es)\b/.test(localeTag)
        ? `${localeTag.slice(0, 2)}-US`
        : localeTag;
  return new Intl.NumberFormat(isZloty(currency) ? 'pl-PL' : reader, {
    style: 'currency',
    currency,
    // Intl can round HUF and ALL to whole units, but salon prices are always in hundredths.
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(hundredths / 100);
}

/** The same without ",00": for amounts that are always whole, like an ordered gift voucher. */
export function formatWholeMoney(hundredths: number, currency: string, localeTag: string): string {
  return formatMoney(hundredths, currency, localeTag).replace(/[.,]00(?!\d)/, '');
}

/** The currency next to a bare number (a CSV cell): "zł" for zloty, otherwise the ISO code. */
export function currencySign(currency: string): string {
  return isZloty(currency) ? 'zł' : currency;
}

/** 1.005 → 101: the binary error of a decimal price (100.49999…) must not cost a grosz. */
export const inHundredths = (price: number): number => Math.round(Number((price * 100).toFixed(6)));
