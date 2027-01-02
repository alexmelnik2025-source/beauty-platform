import { addDays, todayIn, type ClientApi, type Slot } from './api';
import { parseInstant, slotsByDay } from './format';
import { recentReads } from './shop';
import { withNetworkTimeout } from './withNetworkTimeout';

/**
 * The nearest free times to book the same service with the same specialist again. No React
 * Native here — tested in Vitest (test/nearest-times.test.ts).
 */
export const NEAREST_TIMES = 3;
/** Days asked for, one request each: the second only when the first has too few days. */
const RANGES = [7, 14];
/** Two times of one day are worth offering when they are really different. */
const APART_MS = 60 * 60_000;

export interface SameAgain {
  slug: string;
  serviceId: string;
  staffId: string;
  /** The salon's: its days are not the phone's. */
  timezone: string;
}

/** The first time of each of the nearest days; with fewer days, later times of the same days. */
export function pickNearest(slots: Slot[], staffId: string, now = Date.now()): Slot[] {
  const free = slotsByDay(slots)
    .flatMap((day) => day.slots)
    .filter((slot) => slot.staffIds.includes(staffId) && parseInstant(slot.start) > now)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const picked: Slot[] = [];
  const take = (fits: (slot: Slot) => boolean) => {
    for (const slot of free) {
      if (picked.length === NEAREST_TIMES) return;
      if (!picked.includes(slot) && fits(slot)) picked.push(slot);
    }
  };
  const gap = (a: Slot, b: Slot) => Math.abs(Date.parse(a.start) - Date.parse(b.start));
  take((slot) => picked.every((other) => other.date !== slot.date));
  take((slot) => picked.every((other) => gap(slot, other) >= APART_MS));
  take((slot) => picked.every((other) => gap(slot, other) > 0));
  return picked.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

const recent = recentReads<Slot[]>();

/** At most two requests; a quick return to the screen asks for nothing. */
export function nearestTimes(api: ClientApi, again: SameAgain): Promise<Slot[]> {
  const { slug, serviceId, staffId, timezone } = again;
  return recent.read(api, JSON.stringify([slug, serviceId, staffId]), async () => {
    const slots: Slot[] = [];
    let from = todayIn(timezone);
    for (const days of RANGES) {
      const result = await withNetworkTimeout(
        api.availability(slug, { serviceId, staffId, from, to: addDays(from, days - 1) }),
      );
      if (!Array.isArray(result?.slots)) throw new TypeError('Incomplete free times');
      slots.push(...result.slots);
      const picked = pickNearest(slots, staffId);
      if (new Set(picked.map((slot) => slot.date)).size === NEAREST_TIMES) return picked;
      from = addDays(from, days);
    }
    return pickNearest(slots, staffId);
  });
}

const watching = new Set<() => void>();

/** A time was taken or given back: the next look, and the times on the screen, ask again. */
export function forgetNearestTimes(api: ClientApi) {
  recent.clear(api);
  for (const look of [...watching]) look();
}

export function watchNearestTimes(look: () => void) {
  watching.add(look);
  return () => void watching.delete(look);
}
