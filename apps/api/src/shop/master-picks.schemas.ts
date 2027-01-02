import { checkoutSeller } from './checkout-seller';
import { z } from 'zod';
import { responseSchema } from '../common/openapi';

const price = z.strictObject({
  seller: z.string(),
  salon: z.string(),
  city: z.string().nullable(),
  priceGrosze: z.number().int(),
});
const pick = price.extend({
  marketOfferId: z.uuid(),
  name: z.string(),
  variantLabel: z.string().nullable(),
});
export const pickOptions = responseSchema(
  'MasterPickOptions',
  z.strictObject({
    shared: z.boolean(),
    items: z.array(pick),
  }),
);
export const sharePicks = z.strictObject({
  marketOfferIds: z
    .array(z.uuid().toLowerCase())
    .min(1)
    .max(50)
    .refine((ids) => new Set(ids).size === ids.length),
});
export type SharePicks = z.infer<typeof sharePicks>;
export const myPicks = responseSchema(
  'MasterPicks',
  z.strictObject({
    selection: z
      .strictObject({
        id: z.uuid(),
        staff: z.string(),
        slug: z.string(),
        country: z.string(),
        currency: z.string(),
        items: z.array(
          pick.extend({
            productId: z.uuid(),
            catalogProductId: z.uuid(),
            brand: z.string().nullable(),
            photoId: z.string().nullable(),
            checkoutSeller,
            comparisons: z.array(price),
          }),
        ),
      })
      .nullable(),
  }),
);
