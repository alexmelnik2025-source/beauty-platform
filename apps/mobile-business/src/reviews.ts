import type { ReviewSettings, SalonReviews } from './api';
import { isScheduleDate, type DayLocale } from './day';
import { fill, type Dictionary } from './i18n';

/**
 * "Opinie" in the business app (task 201; reviews themselves — task 165b): what clients wrote
 * after their visits, with the client's name. Everyone in the team opens it; a specialist without
 * "all appointments" gets only reviews of their own visits from the server. No React Native here
 * — tested in Vitest (test/reviews.test.ts).
 */

export type Review = SalonReviews['items'][number];

export const REPLY_LIMIT = 1000;

export function replyProblem(text: string) {
  const length = text.trim().length;
  if (!length) return 'empty';
  if (length > REPLY_LIMIT) return 'tooLong';
  return null;
}

const INTL_LOCALE = {
  pl: 'pl-PL',
  uk: 'uk-UA',
  ru: 'ru-RU',
  en: 'en-GB',
  lt: 'lt-LT',
  de: 'de-DE',
  fr: 'fr-FR',
  es: 'es-ES',
  it: 'it-IT',
  pt: 'pt-PT',
  lv: 'lv-LV',
  et: 'et-EE',
  cs: 'cs-CZ',
  sk: 'sk-SK',
  nl: 'nl-NL',
  ro: 'ro-RO',
  bg: 'bg-BG',
  hr: 'hr-HR',
  sl: 'sl-SI',
  da: 'da-DK',
  sv: 'sv-SE',
  fi: 'fi-FI',
  el: 'el-GR',
  hu: 'hu-HU',
} as const;

/** An older page is added below; a review already shown is not repeated. */
export function appendReviews(shown: Review[], page: Review[] | null | undefined): Review[] {
  const seen = new Set<string>();
  return [...shown, ...(page ?? [])].filter((review) => {
    if (!review?.id || seen.has(review.id)) return false;
    seen.add(review.id);
    return true;
  });
}

export function withReviewReply(page: SalonReviews, saved: Review, unansweredOnly: boolean) {
  const items = appendReviews([], page.items);
  const previous = items.find((item) => item.id === saved.id);
  if (!previous) return;
  return {
    ...page,
    unanswered: Math.max(0, page.unanswered + Number(!saved.reply) - Number(!previous.reply)),
    items:
      unansweredOnly && saved.reply
        ? items.filter((item) => item.id !== saved.id)
        : items.map((item) => (item.id === saved.id ? saved : item)),
  };
}

/** "★★★★☆" for 4 of 5. */
export function stars(rating: number): string {
  const full = !Number.isFinite(rating) ? 0 : Math.max(0, Math.min(5, Math.round(rating)));
  return '★'.repeat(full) + '☆'.repeat(5 - full);
}

function formatAverage(
  { count, average }: Pick<SalonReviews, 'count' | 'average'>,
  locale: DayLocale,
) {
  if (
    !Number.isInteger(count) ||
    count <= 0 ||
    typeof average !== 'number' ||
    !(average >= 1 && average <= 5)
  )
    return null;
  return new Intl.NumberFormat(INTL_LOCALE[locale], {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(average);
}

/** "★ 4,7 · opinie: 3", or "Brak opinii." without any. */
export function reviewSummary(
  data: Pick<SalonReviews, 'count' | 'average'>,
  t: Dictionary,
  locale: DayLocale,
): string {
  const average = formatAverage(data, locale);
  if (!average) return t.reviews.none;
  return fill(t.reviews.summary, { average, count: String(data.count) });
}

/**
 * "Anna Nowak · Strzyżenie u Kasia · 5 lis 2026" — who, what, with whom and the visit's day in the
 * salon's time zone. A client who was anonymised is "Klient usunięty".
 */
export function reviewLine(
  review: Review,
  t: Dictionary,
  locale: DayLocale,
  timeZone: string,
): string {
  const parts = [review.customerName ?? t.reviews.removedClient];
  const service = review.serviceName?.trim();
  const staff = review.staffName?.trim();
  if (service && staff) parts.push(fill(t.reviews.service, { service, staff }));
  else if (service || staff) parts.push(service || staff);
  // A timestamp without an offset would use the phone's zone. Date.parse also rolls
  // impossible days such as February 29 in a non-leap year into the next month.
  const start = review.visitStartAt;
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(start) ||
    !isScheduleDate(start.slice(0, 10))
  )
    return parts.join(' · ');
  const instant = Date.parse(start);
  if (Number.isFinite(instant) && timeZone) {
    try {
      parts.push(
        new Intl.DateTimeFormat(INTL_LOCALE[locale], {
          timeZone,
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }).format(new Date(instant)),
      );
    } catch (error) {
      // Keep the review readable when the salon supplied an unknown time zone.
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return parts.join(' · ');
}

/** Task 341: when the client is asked, hours after the visit ends (as in the cabinet). */
export const REVIEW_HOURS = [1, 2, 3, 6, 12, 24, 48, 72] as const;

/** The choices, with a value saved elsewhere (any 1–72) kept in its place. */
export function reviewHoursChoices(current: number): number[] {
  const list: number[] = [...REVIEW_HOURS];
  if (!list.includes(current)) list.push(current);
  return list.sort((a, b) => a - b);
}

/** Whether "Zapisz" would change anything. */
export function reviewSettingsChanged(saved: ReviewSettings, form: ReviewSettings): boolean {
  return saved.enabled !== form.enabled || saved.requestHours !== form.requestHours;
}

/**
 * Task 381: the "★ 5 (12)" chips — stars with reviews (and the chosen one), five first; none
 * while there is only one kind of rating.
 */
export function starChips(
  counts: number[],
  chosen: number | null,
): { rating: number; label: string }[] {
  const shown = [5, 4, 3, 2, 1].filter((n) => (counts[n - 1] ?? 0) > 0 || n === chosen);
  if (shown.length < 2 && chosen === null) return [];
  return shown.map((n) => ({ rating: n, label: `★ ${n} (${counts[n - 1] ?? 0})` }));
}

/** Task 383: "Kasia ★ 4,8 (12)" — a specialist's chip in "Opinie". */
export function staffReviewChip(staff: SalonReviews['staff'][number], locale: DayLocale): string {
  const average = formatAverage(staff, locale);
  return `${staff.displayName}${average ? ` ★ ${average}` : ''} (${staff.count})`;
}

/** Task 420: "Broda ★ 4,5 (6)" — a service's chip in "Opinie". */
export function serviceReviewChip(
  service: SalonReviews['services'][number],
  locale: DayLocale,
): string {
  return staffReviewChip(
    {
      staffId: service.serviceId,
      displayName: service.name,
      count: service.count,
      average: service.average,
    },
    locale,
  );
}

// An answered review disappears from "unanswered", so verify against unfiltered pages.
export async function confirmedReply(
  read: (before?: string) => Promise<SalonReviews>,
  id: string,
  value: string | null,
) {
  const review = await readReview(read, id);
  return review?.reply === value ? review : undefined;
}

export async function readReview(read: (before?: string) => Promise<SalonReviews>, id: string) {
  let before: string | undefined;
  const seen = new Set<string>();
  for (;;) {
    const page = await read(before);
    const review = page.items?.find((item) => item?.id === id);
    if (review) return review;
    if (!page.nextBefore || seen.has(page.nextBefore)) return;
    before = page.nextBefore;
    seen.add(before);
  }
}
