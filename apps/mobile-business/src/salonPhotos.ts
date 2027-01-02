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

/** Use the decoded file type when available (a native picker can convert the original). */
export function checkedPhotoType(blob: Blob, selected?: string | null) {
  const actual = blob.type.trim().toLowerCase();
  const type =
    actual && actual !== 'application/octet-stream' ? actual : selected?.trim().toLowerCase();
  if (
    type &&
    type !== 'application/octet-stream' &&
    !['image/jpeg', 'image/png', 'image/webp'].includes(type)
  )
    return null;
  return photoType(type, '');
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
  if (!Array.isArray(before) || !Array.isArray(after)) return 'unknown';
  const previous = new Set<string>();
  for (const row of before) {
    if (typeof row?.id !== 'string' || !row.id.trim()) return 'unknown';
    previous.add(row.id);
  }
  const unseen = new Set(previous);
  const fresh = new Map<string, PortfolioPhotos[number]>();
  for (const row of after) {
    if (typeof row?.id !== 'string' || !row.id.trim()) return 'unknown';
    if (previous.has(row.id)) {
      unseen.delete(row.id);
      continue;
    }
    if (typeof row.caption !== 'string' || !row.caption.trim()) return 'unknown';
    const prior = fresh.get(row.id);
    if (prior && (prior.caption !== row.caption || prior.serviceName !== row.serviceName))
      return 'unknown';
    fresh.set(row.id, row);
  }
  // A truncated list of old photos alone is not evidence that the upload failed.
  if (!fresh.size && unseen.size) return 'unknown';
  const added = [...fresh.values()];
  if (
    added.some(
      (row) =>
        row.caption === caption && (typeof row.serviceName !== 'string' || !row.serviceName.trim()),
    )
  )
    return 'unknown';
  const matches = added.filter((row) => row.caption === caption && row.serviceName === serviceName);
  if (matches.length === 1 && uniqueName) return 'saved';
  return matches.length ? 'unknown' : 'missing';
}
