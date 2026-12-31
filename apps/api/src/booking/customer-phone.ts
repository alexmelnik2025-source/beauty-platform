import { z } from 'zod';

/** Keep incomplete numbers searchable. Only a full Polish number implies a country code. */
export function customerPhone(value: string): string {
  const compact = value
    .replace(/[\s\u2010-\u2014-]/g, '')
    .replace(/^((?:\+|00)44)\(0\)/, '$1')
    .replace(/[()]/g, '');
  if (/^[1-9]\d{8}$/.test(compact)) return '+48' + compact;
  if (/^48[1-9]\d{8}$/.test(compact)) return '+' + compact;
  return compact.replace(/^00(?=[1-9]\d{6,14}$)/, '+');
}

export const customerPhoneSchema = z
  .string()
  .transform(customerPhone)
  .pipe(z.string().regex(/^\+[1-9]\d{6,14}$/, 'use international format, e.g. +48123456789'));
