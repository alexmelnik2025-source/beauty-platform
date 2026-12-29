import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { AppException } from '../common/app-exception';
import { responseSchema } from '../common/openapi';
import type { Prisma, PromoCode } from '../generated/prisma/client';
import { localToday } from './time';

export function normalizePromoCode(raw: string) {
  return raw.normalize('NFC').replace(/\s/gu, '').toUpperCase();
}

/** Use the same cutoff for both limits and the salon count, even before hold cleanup runs. */
export function countedPromoVisits(): Prisma.AppointmentWhereInput {
  return {
    OR: [
      { status: { in: ['confirmed', 'completed', 'no_show'] } },
      { status: 'held', holdExpiresAt: { gt: new Date() } },
    ],
  };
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
  // The three below may be left out: a new code then gets the defaults (once per client, no other
  // limit, as before they existed) and an edited code keeps what it has.
  firstVisitOnly: z
    .boolean()
    .optional()
    .describe('Only for a client with no other visit in this company that is not cancelled'),
  oncePerClient: z
    .boolean()
    .optional()
    .describe('A client may use the code on one visit only; a cancelled visit gives the use back'),
  maxUses: z
    .number()
    .int()
    .min(1)
    .max(1_000_000)
    .nullable()
    .optional()
    .describe('At most this many visits may carry the code (cancelled ones do not count)'),
});
export const editPromoInput = promoInput.extend({ version: z.number().int().positive() });
export const stopPromoInput = editPromoInput.pick({ version: true });
export const promoListSchema = responseSchema(
  'PromoCodeList',
  z.array(
    z.strictObject({
      ...editPromoInput.shape,
      code: z.string(),
      firstVisitOnly: z.boolean(),
      oncePerClient: z.boolean(),
      maxUses: z.number().int().nullable(),
      id: z.uuid(),
      uses: z.number().int().describe('Visits carrying the code that are not cancelled'),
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
    | 'USED_UP'
    | 'FIRST_VISIT_ONLY'
    | 'OWN_CODE'
    | 'NOT_FOR_SERVICE'
    | 'BETTER_DISCOUNT'
    | 'PRICE_CHANGED'
    | 'DUPLICATE',
) => {
  const messages = {
    NOT_FOUND: 'No such code',
    EXPIRED: 'This code has ended',
    USED: 'You have already used this code',
    USED_UP: 'This code has been used up',
    FIRST_VISIT_ONLY: 'This code is for the first visit only',
    OWN_CODE: 'This is your own code: it is for your friends',
    NOT_FOR_SERVICE: 'Not for this service',
    BETTER_DISCOUNT: 'The current discount is at least as good',
    PRICE_CHANGED: 'Check the new price',
    DUPLICATE: 'This salon already has this code',
  };
  return new AppException(HttpStatus.CONFLICT, 'PROMO_' + reason, messages[reason]);
};
