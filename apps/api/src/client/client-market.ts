import { z } from 'zod';
import { AppException } from '../common/app-exception';
import { responseSchema } from '../common/openapi';
import type { ClientMarket } from '../generated/prisma/client';

const field = z.enum(['street', 'postalCode', 'city']);
export const marketChoice = z.strictObject({
  country: z.string().regex(/^[A-Z]{2}$/),
  address: z
    .strictObject({
      street: z.string().trim().min(1).max(200),
      postalCode: z.string().trim().min(1).max(20),
      city: z.string().trim().min(1).max(100),
      phone: z.string().trim().min(1).max(32),
    })
    .nullable(),
});
export type MarketChoice = z.infer<typeof marketChoice>;

export const marketProfile = responseSchema(
  'ClientMarketProfile',
  z.strictObject({
    selection: marketChoice.nullable(),
    countries: z.array(
      z.strictObject({
        country: z.string(),
        name: z.string(),
        currency: z.string(),
        currencyPrecision: z.number().int(),
        defaultLanguage: z.string(),
        phonePrefix: z.string(),
        localPhonePattern: z.string(),
        postalCodePattern: z.string(),
        addressFields: z.array(field),
      }),
    ),
  }),
);
export type MarketProfile = z.infer<typeof marketProfile>;
export type MarketCountry = MarketProfile['countries'][number];

export function readChoice(row: ClientMarket | null): MarketChoice | null {
  if (!row) return null;
  const { country, street, city, postalCode, phone } = row;
  return {
    country,
    address: street && city && postalCode && phone ? { street, city, postalCode, phone } : null,
  };
}

export function addressOrder(fields: string[]) {
  const result = field.array().length(field.options.length).safeParse(fields);
  return result.success && new Set(fields).size === fields.length ? result.data : null;
}

export function marketData({ country, address }: MarketChoice, countries: MarketCountry[]) {
  const settings = countries.find((c) => c.country === country);
  if (!settings) {
    const message = 'Choose an available country';
    throw new AppException(400, 'VALIDATION_ERROR', message, [{ path: 'country', message }]);
  }
  if (!address) return { country, street: null, city: null, postalCode: null, phone: null };
  const { phonePrefix, localPhonePattern, postalCodePattern } = settings;
  const digits = address.phone.replace(/[\s()-]/g, '');
  const phone = digits.startsWith('+') ? digits : phonePrefix + digits;
  const errors = [];
  if (
    !phone.startsWith(phonePrefix) ||
    !/^\+[1-9]\d{6,14}$/.test(phone) ||
    !new RegExp(localPhonePattern).test(phone.slice(phonePrefix.length))
  )
    errors.push({ path: 'address.phone', message: 'Invalid phone for this country' });
  if (!new RegExp(postalCodePattern).test(address.postalCode))
    errors.push({ path: 'address.postalCode', message: 'Invalid postal code for this country' });
  if (errors.length) throw new AppException(400, 'VALIDATION_ERROR', 'Invalid address', errors);
  return { country, ...address, phone };
}
