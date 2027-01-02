import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import { orderFields } from './shipping.schemas';

const item = z.strictObject({
  orderItemId: z.uuid().toLowerCase(),
  quantity: z.number().int().min(1).max(999),
});
const items = z
  .array(item)
  .max(50)
  .refine(
    (rows) => new Set(rows.map((row) => row.orderItemId)).size === rows.length,
    'Duplicate order item',
  );
const text = z.string().trim().min(1).max(2000);
const request = z.strictObject({
  requestId: z.uuid().toLowerCase().describe('Generate once per submission and reuse on retry'),
  items: items.min(1),
});
export const submitReturn = z.discriminatedUnion('kind', [
  request.extend({ kind: z.literal('withdrawal') }),
  request.extend({ kind: z.enum(['damaged', 'wrong_item', 'complaint']), description: text }),
]);
export const returnAction = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('accepted') }),
  z.strictObject({ status: z.literal('rejected'), rejectionReason: text }),
  z.strictObject({
    status: z.literal('received'),
    resellable: items.describe('Only the received pieces fit for resale. Send [] for none.'),
  }),
  z.strictObject({
    status: z.literal('refunded'),
    refundDate: z.iso.date(),
    refundGrosze: z.number().int().positive().max(2147483647),
  }),
]);
export type SubmitReturn = z.infer<typeof submitReturn>;
export type ReturnAction = z.infer<typeof returnAction>;
export const photoSlot = z.coerce.number().int().min(1).max(4);
const claim = z.strictObject({
  id: z.uuid(),
  orderId: z.uuid(),
  kind: z.enum(['withdrawal', 'damaged', 'wrong_item', 'complaint']),
  status: z.enum(['submitted', 'accepted', 'received', 'refunded', 'rejected']),
  description: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  submittedAt: z.string(),
  acceptedAt: z.string().nullable(),
  receivedAt: z.string().nullable(),
  rejectedAt: z.string().nullable(),
  refundDate: z.string().nullable(),
  refundGrosze: z.number().int().nullable(),
  photoSlots: z.array(z.number().int()),
  items: z.array(item.extend({ resellable: z.number().int().nullable() })),
});
export const orderReturn = responseSchema('OrderReturn', claim);
const details = z.strictObject({
  orderId: z.uuid(),
  status: orderFields.shape.status,
  currency: z.string(),
  shippingGrosze: z.number().int(),
  canCancel: z.boolean(),
  canWithdraw: z.boolean(),
  canComplain: z.boolean(),
  timezone: z.string(),
  withdrawalThrough: z
    .string()
    .nullable()
    .describe('Inclusive local date, available after delivery'),
  items: z.array(
    item.extend({
      name: z.string(),
      unitPriceGrosze: z.number().int(),
      remaining: z.number().int(),
    }),
  ),
  returns: z.array(claim),
});
export const orderReturns = responseSchema('OrderReturns', details);
export const salonReturns = responseSchema(
  'SalonReturns',
  z.strictObject({ orders: z.array(details) }),
);
