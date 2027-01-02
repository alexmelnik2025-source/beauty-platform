import type { Locale } from '../api';
import { fill } from '../i18n';
import { taxPercentInput, type SalesTax } from '../salesTax';
import { salesTaxWords } from './salesTaxWords';

/** "Sales tax on products 8.25%" and its sum; a part without tax has no line. */
export function taxLines(tax: SalesTax | undefined, locale: Locale): [string, number][] {
  if (!tax) return [];
  const w = salesTaxWords[locale];
  const label = (text: string, percent: number) =>
    fill(text, { percent: taxPercentInput(percent, locale) + '%' });
  const lines: [string, number][] = [
    [label(w.serviceTax, tax.servicePercent), tax.serviceTaxGrosze],
    [label(w.productTax, tax.productPercent), tax.productTaxGrosze],
  ];
  return lines.filter(([, cents]) => cents > 0);
}

export const taxLabel = (percent: number, locale: Locale) =>
  fill(salesTaxWords[locale].tax, { percent: taxPercentInput(percent, locale) + '%' });
