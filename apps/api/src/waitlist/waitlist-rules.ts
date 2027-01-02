import type { Location, WaitlistEntry } from '../generated/prisma/client';

/**
 * Owner 08.12.2026: the waiting list's rules about time windows and holding a freed time, shared
 * by the waiting list and the outbox (no Nest dependencies here).
 */

/** "12:00" → 720; "24:00" is the end of the day. */
export const minutesOfDay = (time: string): number => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
};
/** 720 → "12:00". */
export const timeOfDay = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * Owner 08.12.2026: how long a freed time is held for a client who can confirm it in the app
 * (signed in) or asked for a time window, when the salon itself holds nothing (setting 0).
 */
export const CONFIRM_MINUTES = 30;

type Free = { time: string; staffIds?: string[] };
export type Window = Pick<WaitlistEntry, 'windowFrom' | 'windowTo'>;

/**
 * Owner 08.12.2026: the free times that start and end inside the entry's "od – do". `own`: the
 * minutes of specialists who take longer or shorter; only those who fit stay in `staffIds`.
 */
export function inWindow<T extends Free>(
  entry: Window,
  slots: T[],
  durationMinutes: number,
  own: ReadonlyMap<string, number> = new Map(),
): T[] {
  if (entry.windowFrom === null || entry.windowTo === null) return slots;
  const from = entry.windowFrom;
  const to = entry.windowTo;
  return slots.flatMap((s) => {
    const start = minutesOfDay(s.time);
    const fits = (minutes: number) => start >= from && start + minutes <= to;
    if (!s.staffIds) return fits(durationMinutes) ? [s] : [];
    const staffIds = s.staffIds.filter((id) => fits(own.get(id) ?? durationMinutes));
    return staffIds.length ? [{ ...s, staffIds }] : [];
  });
}

/**
 * Owner 08.12.2026: minutes a freed time is held for this entry. The salon's own setting when it
 * holds times; otherwise a signed-in client (they confirm in the app) or a client with a time
 * window still gets 30 minutes to confirm — never a silent booking; 0 = the old "everyone waiting
 * gets one email with the free times" (task 50).
 */
export function holdMinutesFor(
  entry: Pick<WaitlistEntry, 'signedIn' | 'autoBook' | 'windowFrom'> & {
    location: Pick<Location, 'waitlistHoldMinutes'>;
  },
): number {
  if (entry.location.waitlistHoldMinutes > 0) return entry.location.waitlistHoldMinutes;
  return entry.signedIn || entry.autoBook || entry.windowFrom !== null ? CONFIRM_MINUTES : 0;
}
