import type { components } from '@beauty/api-client';
import { intlLocale } from './american';
import { ApiError, type AppointmentDetail, type BusinessApi, type Locale } from './api';

/**
 * Sales tax of a salon in the USA: added on top of the prices, by the owner's own percents. The
 * server counts what is recorded; the same rule here shows the sum before the payment. Salons
 * elsewhere have no `salesTax` at all. No React Native here: tested in test/sales-tax.test.ts.
 */
export type SalesTax = NonNullable<AppointmentDetail['salesTax']>;
export type TaxPercents = Pick<SalesTax, 'servicePercent' | 'productPercent'>;
export type TaxSettings = components['schemas']['SalesTaxSettings'];

/** Half up to a whole cent, in whole numbers, as on the server: 8.875% of $24.00 is $2.13. */
export const taxOf = (cents: number, percent: number) =>
  Math.floor((Math.max(0, cents) * Math.round(percent * 1000) + 50_000) / 100_000);

/** Services and products are rounded once each, never line by line. */
export const billTax = (rates: TaxPercents | undefined, services: number, products: number) => ({
  serviceTax: rates ? taxOf(services, rates.servicePercent) : 0,
  productTax: rates ? taxOf(products, rates.productPercent) : 0,
});

/** "8.875" → 8.875; empty is no tax; anything else, or more than 20% → undefined. */
export function parseTaxPercent(text: string): number | undefined {
  const value = text.trim().replace(',', '.');
  if (value === '') return 0;
  if (!/^\d{1,2}(\.\d{1,3})?$/.test(value)) return undefined;
  const percent = Number(value);
  return percent <= 20 ? percent : undefined;
}

export const taxPercentInput = (percent: number, locale: Locale) =>
  new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 3 }).format(percent);

type Salon = { orgId: string; locationId: string };
const path = (salon: Salon) =>
  `/v1/organizations/${encodeURIComponent(salon.orgId)}/locations/${encodeURIComponent(salon.locationId)}/reports/sales-tax-settings`;

function checked(settings: TaxSettings): TaxSettings {
  const rates = [settings?.servicePercent, settings?.productPercent];
  if (!rates.every((n) => typeof n === 'number' && n >= 0 && n <= 20))
    throw new ApiError(502, 'Invalid sales tax settings');
  return settings;
}

export const readTax = async (api: BusinessApi, salon: Salon) =>
  checked(await api['authed']<TaxSettings>('GET', path(salon)));

export const saveTax = async (api: BusinessApi, salon: Salon, body: TaxPercents) =>
  checked(await api['authed']<TaxSettings>('PUT', path(salon), body));
