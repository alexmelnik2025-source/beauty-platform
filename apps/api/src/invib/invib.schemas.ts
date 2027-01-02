import { z } from 'zod';
import { LOCALES } from '../auth/auth.schemas';
import { responseSchema } from '../common/openapi';
import { MAX_TRAITS, STYLE_KEYS, TRAIT_KEYS } from './styles';
import { WORK_STATES } from './visible';

const locale = z.enum(LOCALES).default('pl');
const keyAndName = z.strictObject({ key: z.string(), name: z.string() });

export const stylesQuery = z.object({
  locale,
  q: z.string().trim().max(60).optional().describe('Typed name, in any language'),
});
export const invibStylesSchema = responseSchema(
  'InvibStyles',
  z.strictObject({ styles: z.array(keyAndName), traits: z.array(keyAndName) }),
);

const degrees = (max: number) => z.coerce.number().min(-max).max(max).optional();
export const feedQuery = z
  .object({
    style: z.enum(STYLE_KEYS).optional(),
    latitude: degrees(90).describe('The client’s place: never stored or logged'),
    longitude: degrees(180),
    radiusKm: z.coerce.number().min(0.1).max(500).optional().describe('Needs the place'),
    city: z.string().trim().min(1).max(100).optional(),
    cursor: z.string().max(200).optional().describe('`next` of the page before'),
    limit: z.coerce.number().int().min(1).max(60).default(30),
  })
  .refine((v) => (v.latitude === undefined) === (v.longitude === undefined), {
    path: ['longitude'],
    message: 'latitude and longitude go together',
  })
  .refine((v) => v.radiusKm === undefined || v.latitude !== undefined, {
    path: ['radiusKm'],
    message: 'needs latitude and longitude',
  });
export type FeedQuery = z.infer<typeof feedQuery>;

export const workQuery = z
  .object({ locale, latitude: degrees(90), longitude: degrees(180) })
  .refine((v) => (v.latitude === undefined) === (v.longitude === undefined), {
    path: ['longitude'],
    message: 'latitude and longitude go together',
  });
export type WorkQuery = z.infer<typeof workQuery>;

const picture = {
  id: z.string(),
  smallUrl: z.string().describe('At most 480 px wide'),
  width: z.number().int().describe('Of the whole photo: for its place before it is loaded'),
  height: z.number().int(),
};
/** Photos only: no names, no prices (owner 02.01.2027). */
export const invibFeedSchema = responseSchema(
  'InvibFeed',
  z.strictObject({ items: z.array(z.strictObject(picture)), next: z.string().nullable() }),
);

export const invibWorkSchema = responseSchema(
  'InvibWork',
  z.strictObject({
    ...picture,
    photoId: z.string(),
    url: z.string(),
    beforeUrl: z.string().nullable(),
    style: keyAndName.nullable(),
    traits: z.array(z.string()),
    service: z
      .strictObject({
        id: z.string(),
        name: z.string(),
        durationMinutes: z.number().int(),
        priceGrosze: z.number().int(),
      })
      .nullable()
      .describe('Null: the specialist does not do it any more'),
    specialist: z.strictObject({
      id: z.string(),
      handle: z.string(),
      name: z.string(),
      photoUrl: z.string().nullable(),
      rating: z.number().nullable(),
      reviewCount: z.number().int(),
    }),
    salon: z.strictObject({
      slug: z.string(),
      name: z.string(),
      city: z.string(),
      currency: z.string(),
      timezone: z.string(),
      distanceKm: z.number().nullable(),
    }),
    others: z.array(z.strictObject(picture)).describe('Other works of the specialist'),
    similar: z
      .array(
        z.strictObject({
          ...picture,
          specialistName: z.string(),
          priceGrosze: z.number().int().nullable(),
          currency: z.string(),
        }),
      )
      .describe('The same haircut by others'),
  }),
);

export const askConsentSchema = z.strictObject({
  style: z.enum(STYLE_KEYS),
  traits: z
    .array(z.enum(TRAIT_KEYS))
    .max(MAX_TRAITS)
    .default([])
    .transform((keys) => [...new Set(keys)]),
});
export type AskConsentInput = z.infer<typeof askConsentSchema>;

const salonWork = z.strictObject({
  id: z.string(),
  state: z.enum(WORK_STATES),
  style: z.string().nullable(),
  traits: z.array(z.string()),
  url: z.string().nullable(),
  beforeUrl: z.string().nullable(),
  askedAt: z.string().nullable(),
  answeredAt: z.string().nullable(),
});
export const visitWorkSchema = responseSchema(
  'VisitInvibWork',
  z.strictObject({
    work: salonWork.nullable(),
    canAdd: z.boolean(),
    /** Why a work cannot be added now. */
    why: z.enum(['visit_not_done', 'no_account', 'refused', 'exists']).nullable(),
  }),
);
export type VisitWorkResponse = z.infer<typeof visitWorkSchema>;

export const invibSettingsSchema = responseSchema(
  'InvibSettings',
  z.strictObject({ review: z.boolean() }),
);
export const invibSettingsBody = z.strictObject({ review: z.boolean() });

/** The words the client sees; a change of their sense is a new version. */
export const CONSENT_VERSION = '2027-01';
export const clientWorksSchema = responseSchema(
  'ClientInvibWorks',
  z.strictObject({
    items: z.array(
      z.strictObject({
        id: z.string(),
        state: z.enum(['asked', 'refused', 'withdrawn', 'given']),
        specialistName: z.string(),
        salonName: z.string(),
        serviceName: z.string(),
        visitDate: z.string().describe('Salon’s local date, for the client only'),
        url: z.string(),
        beforeUrl: z.string().nullable(),
        askedAt: z.string(),
        answeredAt: z.string().nullable(),
      }),
    ),
  }),
);
export type ClientWorksResponse = z.infer<typeof clientWorksSchema>;
export const answerConsentSchema = z.strictObject({ agree: z.boolean() });
