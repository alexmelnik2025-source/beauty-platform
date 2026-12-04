import { z } from 'zod';
import { responseSchema } from '../common/openapi';

export const portfolioQuery = z.object({
  serviceId: z.uuid(),
  caption: z.string().trim().min(1).max(200),
});
export const photoOrder = z.object({ ids: z.array(z.uuid()).max(10) });
const workSchema = z.strictObject({
  id: z.string(),
  url: z.string(),
  caption: z.string(),
  serviceName: z.string(),
});
export const portfolioSchema = responseSchema('PortfolioPhotos', z.array(workSchema));
export const workFields = {
  id: true,
  caption: true,
  exampleService: { select: { name: true } },
} as const;
export function workPhoto(row: {
  id: string;
  caption: string | null;
  exampleService: { name: string } | null;
}) {
  return {
    id: row.id,
    url: `/v1/public/photos/${row.id}`,
    caption: row.caption ?? '',
    serviceName: row.exampleService?.name ?? '',
  };
}
export const profileSchema = responseSchema(
  'SalonProfileSteps',
  z.strictObject({
    cover: z.boolean(),
    salon: z.boolean(),
    description: z.boolean(),
    address: z.boolean(),
    hours: z.boolean(),
    services: z.boolean(),
    portraits: z.boolean(),
    images: z.boolean(),
    portfolio: z.boolean(),
  }),
);
