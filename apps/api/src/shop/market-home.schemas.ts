import { z } from 'zod';
import { marketChoice } from '../client/client-market';
import { responseSchema } from '../common/openapi';
import { publicDirectoryQuerySchema } from '../scheduling/public-directory.schemas';
import { publicShopQuerySchema } from './shop.schemas';

export const homeQuery = z.strictObject({
  country: marketChoice.shape.country.optional(),
  city: publicShopQuerySchema.shape.city,
  near: publicDirectoryQuerySchema.shape.near,
});
export type HomeQuery = z.infer<typeof homeQuery>;

export const HOME_LIMIT = 12;
export const homeItem = z.strictObject({
  productId: z.uuid(),
  marketOfferId: z.uuid(),
  catalogProductId: z.uuid(),
  name: z.string(),
  brand: z.string().nullable(),
  variantLabel: z.string().nullable(),
  photoId: z.string().nullable(),
  priceGrosze: z.number().int(),
  currency: z.string(),
  salon: z.strictObject({ slug: z.string(), name: z.string(), city: z.string() }),
});
const visit = z.strictObject({
  appointmentId: z.uuid(),
  startAt: z.iso.datetime(),
  timezone: z.string(),
  items: z.array(homeItem).min(1).max(HOME_LIMIT),
});

export const marketHomeSchema = responseSchema(
  'MarketHome',
  z.strictObject({
    nextVisit: visit.optional(),
    masterPicks: visit.extend({ recommendationId: z.uuid(), staff: z.string() }).optional(),
    buyAgain: z.array(homeItem).min(1).max(HOME_LIMIT).optional(),
    nearby: z
      .array(homeItem.extend({ distanceKm: z.number().nonnegative().nullable() }))
      .min(1)
      .max(HOME_LIMIT)
      .optional(),
  }),
);
export type MarketHome = z.infer<typeof marketHomeSchema>;
