import { z } from 'zod';
import { SellerStatus, SellerType } from '../generated/prisma/enums';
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
    status: z.enum(SellerStatus),
    version: z.number().int(),
    locationIds: z.array(z.uuid()),
  }),
);
export const sellersSchema = responseSchema('Sellers', z.array(sellerSchema));

export type CreateSellerInput = z.infer<typeof createSellerSchema>;
export type SellerResponse = z.infer<typeof sellerSchema>;

const country = z.string().regex(/^[A-Z]{2}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
const profileFields = z.strictObject({
  sellerType: z.enum(SellerType),
  legalName: text(200),
  registrationNumber: text(64),
  registrationCountry: country,
  legalAddress: text(400),
  taxStatus: text(100),
  vatId: text(32).nullable(),
  representative: text(120),
  contactEmail: z.string().trim().max(254).pipe(z.email()),
  contactPhone: text(32)
    .regex(/^\+?[0-9 ()-]+$/)
    .refine((value) => value.replace(/\D/g, '').length >= 6),
  returnCountry: country,
  returnAddress: text(400),
});

export const submitProfileSchema = profileFields.extend({
  version: z.number().int().positive(),
  agreementVersion: text(40),
  acceptAgreement: z.literal(true),
});

export const sellerProfileSchema = responseSchema(
  'SellerProfile',
  z.strictObject({
    seller: sellerSchema,
    profile: profileFields
      .extend({
        agreementVersion: z.string(),
        acceptedBy: z.uuid(),
        acceptedAt: z.iso.datetime(),
      })
      .nullable(),
    agreementVersion: z.string(),
    countries: z.array(z.strictObject({ iso2: country, name: z.string() })),
    permittedCountries: z.array(country),
  }),
);

export type SubmitProfile = z.infer<typeof submitProfileSchema>;
export type SellerProfileResponse = z.infer<typeof sellerProfileSchema>;
