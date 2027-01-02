import { z } from 'zod';
import { responseSchema } from '../common/openapi';
import { photoLink, WORK_STATES, workState } from '../invib/visible';
import type { InvibConsent } from '../generated/prisma/client';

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
/** The salon's own view: also works nobody else sees yet, with their state in InVib. */
const ownWorkSchema = workSchema.extend({
  invib: z.strictObject({ id: z.string(), state: z.enum(WORK_STATES) }).nullable(),
});
export const ownPortfolioSchema = responseSchema('OwnPortfolio', z.array(ownWorkSchema));
export const portfolioSchema = responseSchema('PortfolioPhotos', z.array(workSchema));
/** N22: every specialist of the salon with their works, for "Zdjęcia" of the salon's app. */
export const teamPortfolioSchema = responseSchema(
  'TeamPortfolio',
  z.array(
    z.strictObject({
      staffId: z.string(),
      name: z.string(),
      photoUrl: z.string().nullable(),
      /** False: switched off in the salon, but the works stayed; they can only be removed. */
      active: z.boolean(),
      /** Whether the person asking may add and remove works here. */
      editable: z.boolean(),
      works: z.array(ownWorkSchema),
    }),
  ),
);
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
    url: photoLink(row.id),
    caption: row.caption ?? '',
    serviceName: row.exampleService?.name ?? '',
  };
}
export const ownWorkFields = {
  ...workFields,
  hiddenAt: true,
  invib: { select: { id: true, consent: true, approvedAt: true, personId: true } },
} as const;
/** With a signed link: a photo that waits for the client has no public one. */
export function ownWork(
  row: Parameters<typeof workPhoto>[0] & {
    hiddenAt: Date | null;
    invib: {
      id: string;
      consent: InvibConsent;
      approvedAt: Date | null;
      personId: string | null;
    } | null;
  },
  secret: string,
) {
  const state = row.invib && workState(row.invib, row);
  const open = !row.hiddenAt && (!state || state === 'shown');
  return {
    ...workPhoto(row),
    url: photoLink(row.id, undefined, open ? undefined : secret),
    invib: row.invib && { id: row.invib.id, state: state! },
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
