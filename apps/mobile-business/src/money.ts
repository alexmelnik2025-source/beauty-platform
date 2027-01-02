/**
 * Owner 26.12: money in Polish zloty reads "zł" in every interface language, never "PLN" —
 * "1 234,50 zł", as the client app writes it. Other currencies keep the reader's own format.
 */
const ZLOTY_LOCALE = 'pl-PL';

type Currency = string | null | undefined;

function currencyCode(currency: Currency) {
  return currency?.trim() ?? '';
}

/** The Intl locale for an amount of money: Polish for zloty, otherwise the reader's own. */
export function moneyLocale(currency: Currency, locale: string): string {
  const code = currencyCode(currency).toUpperCase();
  // "$20", not "US$20" or "20 US$".
  if (code === 'USD' && /^(en|es)\b/.test(locale)) return `${locale.slice(0, 2)}-US`;
  return code === 'PLN' ? ZLOTY_LOCALE : locale === 'pt' ? 'pt-PT' : locale;
}

/** The currency in a field label or next to a bare number: "zł", "$", otherwise the code. */
export function currencySign(currency: Currency): string {
  const code = currencyCode(currency);
  return code.toUpperCase() === 'PLN' ? 'zł' : code.toUpperCase() === 'USD' ? '$' : code;
}
