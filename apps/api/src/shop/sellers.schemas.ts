import { z } from 'zod';
import { responseSchema } from '../common/openapi';

export const createSellerSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  locationIds: z
    .array(z.uuid().toLowerCase())
    .default([])
    .refine((ids) => new Set(ids).size === ids.length, 'Duplicate location'),
});

export const sellerSchema = responseSchema(
  'Seller',
  z.strictObject({
    id: z.uuid(),
    organizationId: z.uuid(),
    name: z.string(),
    status: z.literal('draft'),
    version: z.number().int(),
    locationIds: z.array(z.uuid()),
  }),
);
export const sellersSchema = responseSchema('Sellers', z.array(sellerSchema));

export type CreateSellerInput = z.infer<typeof createSellerSchema>;
export type SellerResponse = z.infer<typeof sellerSchema>;
