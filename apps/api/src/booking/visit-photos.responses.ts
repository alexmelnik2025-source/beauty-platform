import { z } from 'zod';
import { responseSchema } from '../common/openapi';

/** Task 80b: a client's example photo; `url` is a signed link that works for an hour. */
export const visitPhotoSchema = responseSchema(
  'VisitPhoto',
  z.strictObject({
    id: z.string(),
    url: z.string().describe('Signed link to the picture, valid for an hour (for <img>)'),
    contentType: z.string(),
    sizeBytes: z.number().int(),
    createdAt: z.string(),
  }),
);
export type VisitPhotoResponse = z.infer<typeof visitPhotoSchema>;

export const visitPhotoListSchema = responseSchema(
  'VisitPhotoList',
  z.strictObject({
    items: z.array(visitPhotoSchema),
    deleteAfter: z
      .string()
      .nullable()
      .describe('When the photos are deleted (90 days after the visit); null for a hold'),
  }),
);
export type VisitPhotoListResponse = z.infer<typeof visitPhotoListSchema>;

export const resultPhotoSchema = responseSchema(
  'ResultPhoto',
  visitPhotoSchema.extend({ label: z.enum(['before', 'after']) }),
);
export type ResultPhotoResponse = z.infer<typeof resultPhotoSchema>;

export const resultPhotoListSchema = responseSchema(
  'ResultPhotoList',
  z.strictObject({ items: z.array(resultPhotoSchema) }),
);
export type ResultPhotoListResponse = z.infer<typeof resultPhotoListSchema>;

export const customerPhotosSchema = responseSchema(
  'CustomerResultPhotos',
  z.strictObject({
    visits: z
      .array(
        z.strictObject({
          appointmentId: z.string(),
          start: z.string(),
          service: z.strictObject({ id: z.string(), name: z.string() }),
          staff: z.strictObject({ id: z.string(), displayName: z.string() }),
          mayChange: z
            .boolean()
            .describe('Whether the caller may withdraw the consent and erase these photos'),
          photos: z.array(resultPhotoSchema),
        }),
      )
      .describe('Visits with result photos at this location, newest first'),
  }),
);
export type CustomerPhotosResponse = z.infer<typeof customerPhotosSchema>;
