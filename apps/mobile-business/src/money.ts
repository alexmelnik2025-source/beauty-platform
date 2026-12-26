/**
 * Owner 26.12: money in Polish zloty reads "zł" in every interface language, never "PLN" —
 * "1 234,50 zł", as the client app writes it. Other currencies keep the reader's own format.
 */
const ZLOTY_LOCALE = 'pl-PL';

function isZloty(currency: string) {
  return currency.toUpperCase() === 'PLN';
}

/** The Intl locale for an amount of money: Polish for zloty, otherwise the reader's own. */
export function moneyLocale(currency: string, locale: string): string {
  return isZloty(currency) ? ZLOTY_LOCALE : locale;
}

/** The currency in a field label or next to a bare number: "zł" for zloty, otherwise the code. */
export function currencySign(currency: string): string {
  return isZloty(currency) ? 'zł' : currency;
}
