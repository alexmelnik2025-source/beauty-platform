import type { InstantRange, LocalInterval } from '../scheduling/slots';
import { zonedToInstant } from '../scheduling/time';
import { merge, subtract } from './occupancy';

const MINUTE_MS = 60_000;
/** A longer gap is not a break but two shifts. */
const LONGEST_BREAK_MS = 120 * MINUTE_MS;
export const DEFAULT_FULL_DAY = 480;

/**
 * The length of a specialist's shift on one local day. Breaks and blocked time inside it belong to
 * the day; time off does not, and a day that is blocked or off as a whole is 0.
 */
export function shiftMinutes(
  intervals: LocalInterval[],
  timeOff: InstantRange[],
  blocks: InstantRange[],
  date: string,
  timeZone: string,
): number {
  const work = merge(
    intervals.map((i) => ({
      start: zonedToInstant(date, i.startMinute, timeZone),
      end: zonedToInstant(date, i.endMinute, timeZone),
    })),
  );
  const off = merge(timeOff);
  const pieces = subtract(work, merge([...off, ...blocks]));
  let total = 0;
  for (const [i, piece] of pieces.entries()) {
    total += piece.end - piece.start;
    const next = pieces[i + 1];
    if (!next || next.start - piece.end > LONGEST_BREAK_MS) continue;
    const rest = subtract([{ start: piece.end, end: next.start }], off);
    total += rest.reduce((sum, r) => sum + (r.end - r.start), 0);
  }
  return Math.round(total / MINUTE_MS);
}

/** A full day brings the whole amount, a shorter one its share; a longer one is a full day. */
export const dayTarget = (amountGrosze: number, minutes: number, fullDayMinutes: number) =>
  Math.round((amountGrosze * Math.min(minutes, fullDayMinutes)) / fullDayMinutes);

export interface PlanRate {
  staffId: string | null;
  fromDate: Date;
  amountGrosze: number | null;
  fullDayMinutes: number | null;
  version: number;
}

/** The last saved row that had begun by `date`. */
export function rateOn<T extends PlanRate>(
  rates: T[],
  staffId: string | null,
  date: string,
): T | undefined {
  return rates
    .filter((r) => r.staffId === staffId && r.fromDate.toISOString().slice(0, 10) <= date)
    .sort((a, b) => b.version - a.version)[0];
}

/** What applies to everybody and to each specialist on `date`. */
export function planOn(rates: PlanRate[], date: string) {
  const salon = rateOn(rates, null, date);
  const amount = salon?.amountGrosze ?? null;
  return {
    amountGrosze: amount,
    fullDayMinutes: salon?.fullDayMinutes ?? DEFAULT_FULL_DAY,
    own: (staffId: string) => rateOn(rates, staffId, date)?.amountGrosze ?? null,
    of: (staffId: string) => rateOn(rates, staffId, date)?.amountGrosze ?? amount,
  };
}
