import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import { homeItem, homeQuery } from './market-home.schemas';

export const cosmeticsQuery = homeQuery.pick({ country: true });
export type CosmeticsQuery = z.infer<typeof cosmeticsQuery>;

export const COSMETICS_LIMIT = 50;
const product = homeItem
  .pick({ name: true, brand: true, variantLabel: true, photoId: true, salon: true })
  .extend({
    at: z.iso.datetime(),
    timezone: z.string(),
    offer: homeItem.nullable().describe('What the client can buy now; null = not on sale.'),
  });
const fromVisit = product.extend({ appointmentId: z.uuid(), staff: z.string() });

export const myCosmeticsSchema = responseSchema(
  'MyCosmetics',
  z.strictObject({
    used: z.array(fromVisit).max(COSMETICS_LIMIT),
    recommended: z.array(fromVisit).max(COSMETICS_LIMIT),
    bought: z.array(product).max(COSMETICS_LIMIT),
    reminders: z
      .boolean()
      .describe('N65: false = the client turned off the reminder to buy a product again.'),
  }),
);
export const buyAgainSwitch = responseSchema(
  'BuyAgainReminders',
  z.strictObject({ reminders: z.boolean() }),
);
export type BuyAgainSwitch = z.infer<typeof buyAgainSwitch>;
export type MyCosmetics = z.infer<typeof myCosmeticsSchema>;
