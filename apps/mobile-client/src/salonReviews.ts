import type { Locale, PublicReviews } from './api';
import { formatInstant, LOCALE_TAGS, parseInstant } from './format';
import { fill, type Dictionary } from './i18n';

/**
 * Task 212: "Opinie" on the salon page of the client app — the same reviews as on the salon's
 * booking page (task 165b) with the salon's answers (task 211). No client data comes from the
 * server. No React Native here — tested in Vitest (test/salonReviews.test.ts).
 */

export type SalonReview = PublicReviews['items'][number];

type ReviewFilter = { staffId: string | null; rating: number | null };

/** A repeated choice keeps the displayed pages. A new specialist starts with all ratings. */
export function changedReviewFilter(
  current: ReviewFilter,
  choice: { staffId: string | null } | { rating: number | null },
): ReviewFilter | null {
  if ('staffId' in choice) {
    return choice.staffId === current.staffId ? null : { staffId: choice.staffId, rating: null };
  }
  return choice.rating === current.rating ? null : { ...current, rating: choice.rating };
}

export function reviewFieldError(rating: number, text: string): 'rating' | 'text' | undefined {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return 'rating';
  if (text.trim().length > 1000) return 'text';
}

/** "4,7" — one decimal in the client's language. */
export function oneDecimal(value: number, locale: Locale): string {
  return new Intl.NumberFormat(LOCALE_TAGS[locale], {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value);
}

function validAverage(value: number | null | undefined): value is number {
  return typeof value === 'number' && value >= 1 && value <= 5;
}

/** "★ 4,7 · opinie: 3"; null when there is nothing to show. */
export function salonReviewSummary(
  data: Pick<PublicReviews, 'enabled' | 'count' | 'average'>,
  t: Dictionary,
  locale: Locale,
): string | null {
  if (
    !data?.enabled ||
    !Number.isInteger(data.count) ||
    data.count <= 0 ||
    !validAverage(data.average)
  )
    return null;
  return fill(t.salonReviews.summary, {
    average: oneDecimal(data.average, locale),
    count: String(data.count),
  });
}

/** "Kasia ★ 4,5 (2)" — a specialist's chip. */
export function staffChip(staff: PublicReviews['staff'][number], locale: Locale): string {
  const avg =
    staff.count === 0 || !validAverage(staff.average)
      ? ''
      : ` ★ ${oneDecimal(staff.average, locale)}`;
  const count = Number.isInteger(staff.count) && staff.count >= 0 ? ` (${staff.count})` : '';
  return `${staff.displayName ?? ''}${avg}${count}`.trim();
}

/** "Kasia · Strzyżenie · 5 lis 2026" — with whom, what and when the review was written. */
export function salonReviewLine(review: SalonReview, locale: Locale): string {
  const day = formatInstant(review.createdAt, locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return [review.staffName?.trim(), review.serviceName?.trim(), day].filter(Boolean).join(' · ');
}

/** Newest first, keeping page order for equal timestamps and the first copy of each review. */
export function appendSalonReviews(shown: SalonReview[], page: SalonReview[]): SalonReview[] {
  const seen = new Set(shown.map((r) => r.id));
  const result = [...shown];
  for (const review of page ?? []) {
    if (!review?.id?.trim() || seen.has(review.id)) continue;
    result.push(review);
    seen.add(review.id);
  }
  // Parsing also validates the calendar day. Do it once per item, outside the comparator.
  return result
    .map((review) => {
      const time = parseInstant(review.createdAt);
      return { review, time: Number.isNaN(time) ? -Infinity : time };
    })
    .sort((a, b) => b.time - a.time)
    .map(({ review }) => review);
}

export function applyReviewPage(
  shown: SalonReview[],
  page: Pick<PublicReviews, 'items' | 'nextBefore'>,
  before?: string,
  previousCursors: readonly string[] = [],
) {
  const next = page.nextBefore?.trim() ? page.nextBefore : null;
  const repeated =
    before !== undefined && next !== null && (next === before || previousCursors.includes(next));
  return {
    items: appendSalonReviews(before ? shown : [], page.items),
    next: repeated ? null : next,
  };
}

/** "★★★★☆" for 4 of 5. */
export function starText(rating: number): string {
  const full = Math.max(0, Math.min(5, Math.round(rating) || 0));
  return '★'.repeat(full) + '☆'.repeat(5 - full);
}

/**
 * Task 381: the "★ 5 (12)" chips — stars with reviews (and the chosen one), five first; none
 * while there is only one kind of rating.
 */
export function starChips(
  stars: number[],
  chosen: number | null,
): { rating: number; label: string }[] {
  if (!stars) return [];
  const counts = stars.map((count) => (Number.isInteger(count) && count > 0 ? count : 0));
  const shown = [5, 4, 3, 2, 1].filter((n) => (counts[n - 1] ?? 0) > 0 || n === chosen);
  if (shown.length < 2 && chosen === null) return [];
  return shown.map((n) => ({ rating: n, label: `★ ${n} (${counts[n - 1] ?? 0})` }));
}
