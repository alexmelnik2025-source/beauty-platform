import { SPOKEN_ORDER } from './staffLanguageCodes';
import { ApiError, parseEmail, type BookingContact, type PublicLocation, type Slot } from './api';
import { parseInstant } from './format';
import { normalizePhone } from './phone';
import type { VisitWishes } from './wishes';

/**
 * Booking in the app (service → specialist → time → details → code), the same steps and rules
 * as the web booking page. No React Native here — tested in Vitest (test/booking.test.ts).
 */

/** Only the steps this client goes through: "Step 2 of 4" counts nothing they never see. */
export function bookingSteps(shown: {
  staff: boolean;
  /** false: the time was chosen before the booking opened. */
  time?: boolean;
  details: boolean;
  wishes: boolean;
  /** false: a client who is not signed in books with a code instead. */
  summary?: boolean;
}) {
  const steps = ['staff', 'time', 'details', 'wishes', 'summary'] as const;
  return steps.filter((key) => shown[key] ?? true);
}

export type BookingStep = 'service' | 'staff' | 'time' | 'details' | 'code' | 'done';

/** The booking asks for the free times of this many days first (as on the web). */
export const BOOKING_DAYS = 21;
/** The server gives the free times of at most this many days at once. */
export const DAYS_AT_ONCE = 31;

/** All the days the salon takes bookings for: today and the last one included. */
export function openDays(salon: Partial<Pick<PublicLocation, 'bookingHorizonDays'>>): number {
  const horizon = salon.bookingHorizonDays;
  return Number.isSafeInteger(horizon) && horizon! >= 0 ? horizon! + 1 : BOOKING_DAYS;
}

/** The form as the client typed it. */
export interface ContactForm {
  name: string;
  phone: string;
  email: string;
  acceptTerms: boolean;
  marketingConsent: boolean;
}

export type ContactProblem = 'name' | 'phone' | 'email' | 'terms';

/** The details ready to send, or the first thing to fix (checked before asking the server). */
export function checkContact(
  form: ContactForm,
  /** The salon's country code, for a number typed without one. */
  dial = '48',
): { ok: true; contact: BookingContact } | { ok: false; problem: ContactProblem } {
  const name = form.name.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 100) return { ok: false, problem: 'name' };
  const phone = normalizePhone(form.phone, dial);
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) return { ok: false, problem: 'phone' };
  const email = parseEmail(form.email);
  if (!email || email.length > 254) return { ok: false, problem: 'email' };
  if (!form.acceptTerms) return { ok: false, problem: 'terms' };
  return {
    ok: true,
    contact: { name, phone, email, acceptTerms: true, marketingConsent: form.marketingConsent },
  };
}

function offersService(staff: PublicLocation['staff'][number], serviceId: string): boolean {
  return !!staff?.id && Array.isArray(staff.serviceIds) && staff.serviceIds.includes(serviceId);
}

/** Specialists who do this service (the "any specialist" choice comes first on the screen). */
export function staffFor(salon: PublicLocation, serviceId: string): PublicLocation['staff'] {
  return (salon.staff ?? []).filter((s) => offersService(s, serviceId));
}

type SpokenLanguage = PublicLocation['staff'][number]['languages'][number];

/**
 * Task 81: languages worth a "Speaks" chip on the specialist step — spoken by some, not all,
 * of the specialists (a language everyone speaks would filter nothing).
 */
export function filterLanguages(staff: PublicLocation['staff']): SpokenLanguage[] {
  return SPOKEN_ORDER.filter((code) => {
    const n = staff.filter((s) => (s.languages ?? []).includes(code)).length;
    return n > 0 && n < staff.length;
  });
}

/** The specialists who speak any of the languages (task 192); none chosen = no filter. */
export function speakingStaff(
  staff: PublicLocation['staff'],
  languages: SpokenLanguage[],
): PublicLocation['staff'] {
  return languages.length > 0
    ? staff.filter((s) => (s.languages ?? []).some((code) => languages.includes(code)))
    : staff;
}

/**
 * Task 160c: specialists speaking a language chosen in the catalogue come first; otherwise the
 * salon's own order.
 */
export function speakersFirst<T extends { languages?: string[] }>(
  staff: T[],
  chosen: string[],
): T[] {
  if (chosen.length === 0) return staff;
  const speaks = (s: T) => (s.languages ?? []).some((code) => chosen.includes(code));
  return [...staff.filter(speaks), ...staff.filter((s) => !speaks(s))];
}

/** One line under a service: the specialists with the same own price and length (task 70c). */
export interface PriceRow {
  staff: PublicLocation['staff'];
  priceGrosze: number;
  durationMinutes: number;
}

/**
 * Task 70c (as 70b on the web): a service's specialists grouped by their own price and length
 * (tasks 62, 70a), cheapest first, in the salon's order within a line ("Marek, Tomek — 90 zł").
 */
export function priceRows(
  salon: PublicLocation,
  serviceId: string,
  staff: PublicLocation['staff'] = salon.staff,
): PriceRow[] {
  const service = salon.services?.find((s) => s?.id === serviceId);
  if (!service) return [];
  const rows: PriceRow[] = [];
  const byPrice = new Map<number, Map<number, PriceRow>>();
  for (const s of staff ?? []) {
    if (!offersService(s, serviceId)) continue;
    const own = s.prices?.find((p) => p?.serviceId === serviceId);
    const priceGrosze = own?.priceGrosze ?? service.priceGrosze;
    const durationMinutes = own?.durationMinutes ?? service.durationMinutes;
    let byDuration = byPrice.get(priceGrosze);
    if (!byDuration) {
      byDuration = new Map();
      byPrice.set(priceGrosze, byDuration);
    }
    const row = byDuration.get(durationMinutes);
    if (row) row.staff.push(s);
    else {
      const group = { staff: [s], priceGrosze, durationMinutes };
      rows.push(group);
      // Preserve strict equality: NaN never matched another row.
      if (!Number.isNaN(priceGrosze) && !Number.isNaN(durationMinutes)) {
        byDuration.set(durationMinutes, group);
      }
    }
  }
  return rows.sort(
    (a, b) => a.priceGrosze - b.priceGrosze || a.durationMinutes - b.durationMinutes,
  );
}

/** "Book again" / "Book" from a loyalty card: start with this service and specialist. */
export interface BookingPreset {
  /** Open the specialist step from a service on the salon page. */
  chooseStaff?: boolean;
  /** Missing (task Q2): a specialist's QR code or link — only who, the service is still chosen. */
  serviceId?: string;
  staffId?: string | null;
  /** Task Q3 (screen C): "Umów kolejną wizytę" — products to put aside for the new visit. */
  productIds?: string[];
  /** A choice saved on the completed visit is transferred by the server on confirmation. */
  productsSavedForNext?: boolean;
  /**
   * A free time chosen before the booking opens (RebookTimes, the search): it is held at once and
   * only the summary is left. Needs `serviceId` and `staffId`; otherwise the booking opens as usual.
   */
  at?: Slot;
  /** N13: the same from a link (?start=…, an instant): the salon's day and hour are read later. */
  start?: string;
  /** With `at`, from the search: held for a guest too, who then gives their details. */
  holdForGuest?: boolean;
  /** N24: booked from a work in InVib — its specialist sees the photo at the visit. */
  invibWork?: { id: string; smallUrl: string; staffId: string; specialistName: string };
  /** With `at`: the wishes of the last visit, to be sent again unless the client changes them. */
  wishes?: VisitWishes;
  /** A friend's code from a link (?ref=…): filled in and checked by itself in the summary. */
  promoCode?: string;
}

/**
 * Where the booking starts. With a preset: the free times of the same specialist, or the
 * choice of specialist when that one no longer does the service (`staffGone`), or the price
 * list when the salon no longer takes the service online (`serviceGone`).
 */
export function bookingStart(
  salon: PublicLocation,
  preset?: BookingPreset,
): {
  step: BookingStep;
  serviceId: string;
  staffId?: string;
  gone?: 'service' | 'staff';
  /** Task Q2: the specialist of the QR code — their times open straight after the service. */
  qrStaffId?: string;
} {
  if (!preset) return { step: 'service', serviceId: '' };
  if (!preset.serviceId) {
    const qr = salon.staff?.find((s) => s?.id === preset.staffId);
    return qr
      ? { step: 'service', serviceId: '', qrStaffId: qr.id }
      : { step: 'service', serviceId: '' };
  }
  if (!salon.services?.some((s) => s?.id === preset.serviceId)) {
    return { step: 'service', serviceId: '', gone: 'service' };
  }
  const who = staffFor(salon, preset.serviceId);
  if (preset.staffId && who.some((s) => s.id === preset.staffId)) {
    return { step: 'time', serviceId: preset.serviceId, staffId: preset.staffId };
  }
  // With one specialist there is nothing to choose (as when the client taps the service).
  const gone = preset.staffId ? ('staff' as const) : undefined;
  if (who.length === 1 && !preset.chooseStaff) {
    return {
      step: 'time',
      serviceId: preset.serviceId,
      staffId: who[0]!.id,
      ...(gone && { gone }),
    };
  }
  return { step: 'staff', serviceId: preset.serviceId, ...(gone && { gone }) };
}

/**
 * The time chosen in advance, if this client can go straight to the summary with it: signed in,
 * and the same specialist still does the service. Anything else is booked the ordinary way.
 */
export function quickTime(
  start: ReturnType<typeof bookingStart>,
  preset: BookingPreset | undefined,
  signedIn: boolean,
  /** The salon's, for the time of a link. */
  timeZone?: string,
  now = Date.now(),
): Slot | undefined {
  const chosen =
    signedIn && start.step === 'time' && !start.gone && start.staffId === preset?.staffId;
  if (!chosen) return undefined;
  if (preset?.at || !preset?.start || !timeZone || !preset.staffId) return preset?.at;
  // A link opened too late: the free times of today open as usual.
  const at = new Date(preset.start);
  if (!(at.getTime() > now)) return undefined;
  const part = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  );
  return {
    start: at.toISOString(),
    date: `${part.year}-${part.month}-${part.day}`,
    time: `${part.hour}:${part.minute}`,
    staffIds: [preset.staffId],
    // The held time comes back with its real price.
    discountPercent: null,
  };
}

/** Group the salon’s local slot times, omitting empty parts. */
export function dayParts(
  slots: Slot[],
): { part: 'morning' | 'afternoon' | 'evening'; slots: Slot[] }[] {
  const morning: Slot[] = [];
  const afternoon: Slot[] = [];
  const evening: Slot[] = [];
  for (const slot of slots) {
    const time = slot?.time;
    if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) continue;
    const hour = Number.parseInt(time, 10);
    const group = hour < 12 ? morning : hour < 18 ? afternoon : evening;
    group.push(slot);
  }
  return [
    { part: 'morning' as const, slots: morning },
    { part: 'afternoon' as const, slots: afternoon },
    { part: 'evening' as const, slots: evening },
  ].filter((group) => group.slots.length > 0);
}

/**
 * What the screen does after an error: back to the times (the held time is gone or no more
 * codes can be sent), fresh times (the time was taken), or stay and show the message.
 */
export function afterBookingError(
  error: unknown,
  stage: 'selecting' | 'held' = 'selecting',
): 'pickTimeAgain' | 'reloadTimes' | 'stay' {
  if (!(error instanceof ApiError)) return 'stay';
  if (error.code === 'SLOT_TAKEN') return stage === 'held' ? 'pickTimeAgain' : 'reloadTimes';
  if (
    error.code &&
    ['HOLD_EXPIRED', 'TOO_MANY_ATTEMPTS', 'TOO_MANY_CODES', 'NOT_FOUND'].includes(error.code)
  ) {
    return 'pickTimeAgain';
  }
  return 'stay';
}

/** "4:59" left of the 10 minutes a time is held. */
export function countdown(expiresAt: string, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.floor((parseInstant(expiresAt) - now) / 1000));
  if (!Number.isFinite(seconds)) return '0:00';
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The web page to change or cancel the visit (the link from the confirmation email). */
export function manageUrl(webUrl: string, locale: string, manageToken: string): string {
  return `${webUrl.replace(/\/+$/, '')}/${locale}/m/${encodeURIComponent(manageToken)}`;
}

/** The salon's booking terms or privacy policy on the web (linked from the consent checkbox). */
export function legalUrl(
  webUrl: string,
  locale: string,
  slug: string,
  doc: 'terms' | 'privacy',
): string {
  const page = doc === 'terms' ? 'regulamin' : 'privacy';
  return `${webUrl.replace(/\/+$/, '')}/${locale}/b/${encodeURIComponent(slug)}/${page}`;
}
