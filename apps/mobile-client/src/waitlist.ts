import { addDays } from './api';
import { dialForTimeZone, normalizePhone } from './phone';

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
