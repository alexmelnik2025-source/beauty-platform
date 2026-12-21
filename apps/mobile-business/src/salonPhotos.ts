import { ApiError, type PortfolioPhotos } from './api';
import type { Dictionary } from './i18n';

/**
 * Task 337: "Dodaj zdjęcie" in "Zdjęcia salonu" of the business app — photos from the phone's
 * gallery go to the booking page. No React Native here — tested in Vitest
 * (test/salonPhotos.test.ts). The server checks the type, the size and the number again.
 */

/** As many photos as the server keeps for one salon (MAX_SALON_PHOTOS in the API). */
export const MAX_SALON_PHOTOS = 10;

/** The picture types the API takes. */
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * The type a picked photo is sent as: a supported picker or blob type, otherwise JPEG (the
 * phone's picker converts other formats, such as HEIC from an iPhone, to JPEG). The same as in
 * the client app (apps/mobile-client/src/wishes.ts).
 */
export function photoType(mimeType: string | null | undefined, blobType: string): string {
  const picked = mimeType?.trim().toLowerCase();
  if (picked && PHOTO_TYPES.includes(picked)) return picked;
  const uploaded = (blobType ?? '').trim().toLowerCase();
  return PHOTO_TYPES.includes(uploaded) ? uploaded : 'image/jpeg';
}

/** How many more photos can be added now (0 = the gallery is full). */
export function photosLeft(count: number): number {
  return Math.max(0, MAX_SALON_PHOTOS - Math.max(0, count));
}

/** Why a photo was not added, in the person's language; null — the usual error text. */
export function uploadErrorText(error: unknown, t: Dictionary): string | null {
  if (!(error instanceof ApiError)) return null;
  const s = t.salon;
  if (error.code === 'TOO_MANY_PHOTOS') return s.photosFull;
  if (error.code === 'PHOTO_TOO_LARGE' || error.status === 413) return s.photoTooLarge;
  if (error.code === 'UNSUPPORTED_PHOTO' || error.status === 415) return s.photoBadType;
  return null;
}

/** Portfolio reads expose the service name only. Never replay an ambiguous upload. */
export function workOutcome(
  before: PortfolioPhotos,
  after: PortfolioPhotos,
  caption: string,
  serviceName: string,
  uniqueName: boolean,
) {
  const added = after.filter((row) => !before.some((old) => old.id === row.id));
  const matches = added.filter((row) => row.caption === caption && row.serviceName === serviceName);
  if (matches.length === 1 && uniqueName) return 'saved';
  if (matches.length || added.some((row) => row.caption === caption && !row.serviceName))
    return 'unknown';
  return 'missing';
}
