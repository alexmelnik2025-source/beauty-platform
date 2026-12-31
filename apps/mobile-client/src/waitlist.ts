import { addDays, type ClientWaitlistEntry } from './api';
import { dialForTimeZone, normalizePhone } from './phone';
import { minutesLeft } from './waitlistOffer';

/**
 * Task 51: the days the waiting list is offered for — the days of the booking window that have
 * no free time for this service (and specialist). Days with free times are booked instead.
 */
export function waitlistDays(today: string, freeDates: Iterable<string>, count: number): string[] {
  const free = new Set(freeDates);
  return Array.from({ length: count }, (_, i) => addDays(today, i)).filter((d) => !free.has(d));
}

/** The waitlist endpoint accepts 7–15 international digits, starting with a country code. */
export function waitlistPhone(phone: string, timezone: string): string | null {
  const normalized = normalizePhone(phone, dialForTimeZone(timezone));
  return /^\+[1-9]\d{6,14}$/.test(normalized) ? normalized : null;
}

/** A second press confirms the existing entry even if the form has since been edited. */
export function waitlistChoice(
  joined: boolean,
  name: string,
  autoBook: boolean,
  phone: string,
  timezone: string,
) {
  if (joined) return { kind: 'joined' } as const;
  if (!name.trim()) return { kind: 'name' } as const;
  const normalized = autoBook ? waitlistPhone(phone, timezone) : null;
  if (autoBook && !normalized) return { kind: 'phone' } as const;
  return { kind: 'join', name: name.trim(), phone: normalized } as const;
}

export type JoinedState = 'waiting' | 'automatic' | 'notified';

/** A freed time can be offered while a repeat join is reading its saved preference. */
export function savedWaitlistState(
  items: ClientWaitlistEntry[],
  slug: string,
  serviceId: string,
  staffId: string | undefined,
  date: string,
): JoinedState {
  const matching = items.filter(
    (entry) =>
      entry?.salon?.slug === slug &&
      entry.serviceId === serviceId &&
      entry.staffId === (staffId ?? null) &&
      entry.date === date,
  );
  const waiting = matching.find((entry) => entry.status === 'waiting');
  if (waiting) return waiting.autoBook ? 'automatic' : 'waiting';
  // An offer can expire before the server moves it back to waiting.
  // Like a waiting entry, it takes precedence over older notifications.
  const offered = matching.filter((entry) => entry.status === 'offered');
  if (offered.length) {
    return offered.some(({ offer }) => !offer || minutesLeft(offer.expiresAt) > 0)
      ? 'notified'
      : 'waiting';
  }
  if (matching.some((entry) => entry.status === 'notified')) return 'notified';
  // The list is capped. The join response still confirmed the date.
  return 'waiting';
}
