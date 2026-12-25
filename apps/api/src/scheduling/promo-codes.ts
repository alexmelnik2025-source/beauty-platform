import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from '../common/app-exception';
import { responseSchema } from '../common/openapi';
import type { PromoCode } from '../generated/prisma/client';
import { localToday } from './time';

export function normalizePromoCode(raw: string) {
  return raw.normalize('NFC').replace(/\s/gu, '').toUpperCase();
}

export const promoInput = z.strictObject({
  code: z
    .string()
    .max(100)
    .transform(normalizePromoCode)
    .pipe(z.string().regex(/^[\p{L}\p{Nd}]{4,20}$/u)),
  percent: z.number().int().min(1).max(100).nullable(),
  amountGrosze: z.number().int().positive().max(10_000_000).nullable(),
  serviceIds: z.array(z.uuid()).max(500),
  validUntil: z.iso.date().nullable(),
});
export const editPromoInput = promoInput.extend({ version: z.number().int().positive() });
export const stopPromoInput = editPromoInput.pick({ version: true });
export const promoListSchema = responseSchema(
  'PromoCodeList',
  z.array(
    z.strictObject({
      ...editPromoInput.shape,
      code: z.string(),
      id: z.uuid(),
      uses: z.number().int(),
      status: z.enum(['active', 'stopped', 'expired']),
    }),
  ),
);

export function promoStatus(
  promo: Pick<PromoCode, 'validUntil' | 'stoppedAt'>,
  timezone: string,
): 'stopped' | 'expired' | 'active' {
  if (promo.stoppedAt) return 'stopped';
  return promo.validUntil && promo.validUntil < new Date(localToday(Date.now(), timezone))
    ? 'expired'
    : 'active';
}

export const promoError = (
  reason:
    | 'NOT_FOUND'
    | 'EXPIRED'
    | 'USED'
    | 'NOT_FOR_SERVICE'
    | 'BETTER_DISCOUNT'
    | 'PRICE_CHANGED'
    | 'DUPLICATE',
) => {
  const messages = {
    NOT_FOUND: 'No such code',
    EXPIRED: 'This code has ended',
    USED: 'Already used',
    NOT_FOR_SERVICE: 'Not for this service',
    BETTER_DISCOUNT: 'The current discount is at least as good',
    PRICE_CHANGED: 'Check the new price',
    DUPLICATE: 'This salon already has this code',
  };
  return new AppException(HttpStatus.CONFLICT, 'PROMO_' + reason, messages[reason]);
};
