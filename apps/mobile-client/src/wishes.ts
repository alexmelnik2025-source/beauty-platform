import type { ImagePickerAsset, ImagePickerResult } from 'expo-image-picker';
import type { Dictionary } from './i18n';
import { ApiError, type ClientAppointment, type VisitPhoto } from './api';

/**
 * Task 80: the client's wishes for a visit — how they want to spend it, a drink, a note
 * for the specialist. Only the questions the salon asks. No React Native here (tested in
 * Vitest, test/wishes.test.ts).
 */
export type VisitWishes = ClientAppointment['wishes'];
export type WishQuestions = ClientAppointment['wishQuestions'];
export type VisitMood = NonNullable<VisitWishes['mood']>;
export type VisitDrink = NonNullable<VisitWishes['drink']>;

export const NO_WISHES: VisitWishes = { mood: null, drink: null, note: null };
export const MOODS: VisitMood[] = ['chat', 'quiet', 'relax'];
export const MOOD_ICON: Record<VisitMood, string> = { chat: '😄', quiet: '🤫', relax: '😌' };
export const DRINK_ICON: Record<VisitDrink, string> = {
  coffee: '☕',
  tea: '🍵',
  water: '💧',
  none: '🙅',
};
export const NOTE_MAX = 200;

/** Does the salon ask anything at all? */
export function asksWishes(q: WishQuestions | null | undefined): q is WishQuestions {
  return Boolean(q && (q.mood || q.drinkMenu?.length || q.drinks?.length || q.note));
}

/** The drinks to offer, plus "nothing" — or none when the salon does not ask. */
export function drinkChoices(q: WishQuestions): VisitDrink[] {
  if (q.drinkMenu?.length) return ['none'];
  return q.drinks?.length ? [...new Set(q.drinks), 'none'] : [];
}

/** After a tap, continue once every choice offered by this salon has an answer. */
export function answeredWishChoices(w: VisitWishes, q: WishQuestions): boolean {
  const { mood, drink, drinkId } = wishesToSend(w, q);
  const hasDrink = !drinkChoices(q).length || Boolean(drink || drinkId);
  return (!q.mood || Boolean(mood)) && hasDrink;
}

/** The chosen answers in one line: "Coffee, in silence" — the drink, the mood, the note. */
export function wishesSummary(
  { wishes, wishQuestions }: Pick<ClientAppointment, 'wishes' | 'wishQuestions'>,
  t: Dictionary,
): string {
  if (!wishes) return '';
  const { drink, drinkId, drinkName, mood, note } = wishes;
  const cup =
    drinkName?.trim() ||
    wishQuestions?.drinkMenu?.find((item) => item.id === drinkId)?.name ||
    (drink ? t.wishStep.drink[drink] : '');
  const manner = mood ? t.wishStep.bookingMood[mood] : '';
  return [
    cup,
    cup && manner ? manner.charAt(0).toLowerCase() + manner.slice(1) : manner,
    note?.trim(),
  ]
    .filter(Boolean)
    .join(', ');
}

/** Did the client change an answer? Empty and missing answers are the same. */
export function wishesChanged(draft: VisitWishes, saved: VisitWishes | null | undefined): boolean {
  return (
    (['mood', 'drink', 'drinkId'] as const).some(
      (field) => (draft[field] ?? null) !== (saved?.[field] ?? null),
    ) || (draft.note ?? '').trim() !== (saved?.note ?? '').trim()
  );
}

/** What is sent: only the questions asked, the note trimmed (empty → null, at most 200). */
export function wishesToSend(w: VisitWishes, q: WishQuestions): VisitWishes {
  // The API counts UTF-16 units. Drop the leading half of an emoji if the cut splits it.
  const note = (w.note ?? '')
    .trim()
    .slice(0, NOTE_MAX)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd();
  return {
    mood: q.mood && w.mood && MOODS.includes(w.mood) ? w.mood : null,
    ...(w.drinkId && q.drinkMenu?.some((d) => d.id === w.drinkId) ? { drinkId: w.drinkId } : {}),
    drink: !w.drinkId && w.drink && drinkChoices(q).includes(w.drink) ? w.drink : null,
    note: q.note && note ? note : null,
  };
}

/** Limits for example photos accepted by the booking API. */
export const MAX_WISH_PHOTO_BYTES = 3 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * The type a picked photo is sent as: a supported picker or blob type, otherwise JPEG (the
 * phone's picker converts other formats, such as HEIC from an iPhone, to JPEG).
 */
export function photoType(mimeType: string | null | undefined, blobType: string): string {
  const picked = mimeType?.toLowerCase();
  if (picked && PHOTO_TYPES.includes(picked)) return picked;
  const uploaded = blobType.toLowerCase();
  return PHOTO_TYPES.includes(uploaded) ? uploaded : 'image/jpeg';
}

/** The web gallery can return more assets than the requested selection limit. */
export function selectedWishPhotos(result: ImagePickerResult, places: number) {
  return result.canceled ? [] : result.assets.slice(0, Math.max(0, places));
}

export async function readWishPhoto(
  asset: Pick<ImagePickerAsset, 'uri' | 'file'>,
  signal: AbortSignal,
): Promise<Blob> {
  let blob: Blob;
  if (asset.file) {
    blob = asset.file;
  } else {
    const response = await fetch(asset.uri, { signal });
    // Local file URIs can return status 0. An HTTP error body is never the selected photo.
    if (response.status >= 400) throw new ApiError(response.status, 'Could not read photo');
    blob = await response.blob();
  }
  // Some local file readers finish even after the picker closes.
  if (signal.aborted) throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
  if (blob.size > MAX_WISH_PHOTO_BYTES) {
    throw new ApiError(413, 'Photo too large', 'PHOTO_TOO_LARGE');
  }
  return blob;
}

/** Only the first pending POST could have succeeded before the connection was lost. */
export function remainingWishUploads(
  pending: ImagePickerAsset[],
  knownIds: string[],
  refreshed: Pick<VisitPhoto, 'id'>[],
) {
  if (!Array.isArray(refreshed)) return pending;
  return refreshed.some((photo) => {
    const id = typeof photo?.id === 'string' ? photo.id.trim() : '';
    return id && !knownIds.includes(id);
  })
    ? pending.slice(1)
    : pending;
}
