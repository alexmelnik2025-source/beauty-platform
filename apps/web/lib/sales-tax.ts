import type { Locale } from './i18n/languages';
import type { AppointmentDetail } from './types';

/** Sales tax of a salon in the USA in the salon cabinet (the salon app's words). */
type Words = Record<
  'title' | 'serviceTax' | 'productTax' | 'tax' | 'collected' | 'inCash' | 'total' | 'returned',
  string
>;
const words: Partial<Record<Locale, Words>> & { en: Words } = {
  pl: {
    title: 'Podatek od sprzedaży',
    serviceTax: 'Podatek od usług {percent}',
    productTax: 'Podatek od produktów {percent}',
    tax: 'Podatek {percent}',
    collected: 'Pobrany podatek od sprzedaży',
    inCash: 'W tym podatek od sprzedaży: {amount}',
    total: 'Razem',
    returned: 'Wraca na kartę podarunkową',
  },
  uk: {
    title: 'Податок з продажу',
    serviceTax: 'Податок на послуги {percent}',
    productTax: 'Податок на товари {percent}',
    tax: 'Податок {percent}',
    collected: 'Зібраний податок з продажу',
    inCash: 'Зокрема податок з продажу: {amount}',
    total: 'Разом',
    returned: 'Повертається на подарунковий сертифікат',
  },
  ru: {
    title: 'Налог с продаж',
    serviceTax: 'Налог на услуги {percent}',
    productTax: 'Налог на товары {percent}',
    tax: 'Налог {percent}',
    collected: 'Собранный налог с продаж',
    inCash: 'В том числе налог с продаж: {amount}',
    total: 'Итого',
    returned: 'Вернётся на подарочный сертификат',
  },
  en: {
    title: 'Sales tax',
    serviceTax: 'Sales tax on services {percent}',
    productTax: 'Sales tax on products {percent}',
    tax: 'Tax {percent}',
    collected: 'Sales tax collected',
    inCash: 'Including sales tax: {amount}',
    total: 'Total',
    returned: 'Back on the gift card',
  },
};

/** The salon cabinet speaks four languages. */
export const salesTaxWords = (locale: Locale) => words[locale] ?? words.en;

const percentText = (percent: number, tag: string) =>
  `${new Intl.NumberFormat(tag, { maximumFractionDigits: 3 }).format(percent)}%`;

export const taxLabel = (percent: number, tag: string, locale: Locale) =>
  salesTaxWords(locale).tax.replace('{percent}', percentText(percent, tag));

/** Half up to a whole cent, in whole numbers, as on the server. */
const taxOf = (cents: number, percent: number) =>
  Math.floor((Math.max(0, cents) * Math.round(percent * 1000) + 50_000) / 100_000);

/**
 * The bill of a visit in the USA; null elsewhere. After the payment the tax is what was taken;
 * before it is counted from the sums on the card, with the bonuses about to be spent: the server says
 * how much of them pays for the service, the rest pays for the products; neither is taxed. The server
 * refuses another sum than `due`.
 */
export function taxedBill(a: AppointmentDetail, spendBonus = 0) {
  const tax = a.salesTax;
  if (!tax || a.priceGrosze === null) return null;
  const products = a.productsGrosze ?? 0;
  const services = a.priceGrosze - (a.discountGrosze ?? 0) - (a.paidBonusGrosze ?? 0);
  const onService = Math.min(spendBonus, a.availableBonusServiceGrosze ?? Math.max(0, services));
  const serviceTax = a.paidAt
    ? tax.serviceTaxGrosze
    : taxOf(services - onService, tax.servicePercent);
  const productTax = a.paidAt
    ? tax.productTaxGrosze
    : taxOf(products - (spendBonus - onService), tax.productPercent);
  const bill = services + products - spendBonus + serviceTax + productTax;
  return {
    products,
    serviceTax,
    productTax,
    /** The most bonuses that can be spent: they never pay the tax. */
    beforeTax: services + products,
    /** With what vouchers have paid or can pay. */
    bill: Math.max(0, bill),
    due: Math.max(0, bill - (a.voucherGrosze ?? 0)),
    /** Vouchers have paid more than the bill has now: the payment gives it back to them. */
    returned: a.paidAt ? 0 : Math.max(0, (a.voucherGrosze ?? 0) - Math.max(0, bill)),
  };
}

/** "Sales tax on products 8.25%" with its sum; a part without tax has no line. */
export function taxLines(
  a: Pick<AppointmentDetail, 'salesTax'>,
  bill: { serviceTax: number; productTax: number },
  tag: string,
  locale: Locale,
): [string, number][] {
  const w = salesTaxWords(locale);
  const label = (text: string, percent: number) =>
    text.replace('{percent}', percentText(percent, tag));
  const lines: [string, number][] = [
    [label(w.serviceTax, a.salesTax!.servicePercent), bill.serviceTax],
    [label(w.productTax, a.salesTax!.productPercent), bill.productTax],
  ];
  return lines.filter(([, cents]) => cents > 0);
}
