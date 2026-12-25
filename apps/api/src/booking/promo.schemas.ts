import { z } from 'zod';
import { responseSchema } from '../common/openapi';
export const promoSnapshot = z.strictObject({
  code: z.string(),
  currency: z.string(),
  discountGrosze: z.number().int(),
});
export const promoQuoteSchema = responseSchema(
  'PromoQuote',
  promoSnapshot.extend({
    priceGrosze: z.number().int(),
    totalGrosze: z.number().int(),
  }),
);
export const applyPromoSchema = z.strictObject({
  code: z.string().min(1).max(100),
  expectedTotalGrosze: z.number().int().nonnegative().optional(),
});
export type PromoRequest = z.infer<typeof applyPromoSchema>;
