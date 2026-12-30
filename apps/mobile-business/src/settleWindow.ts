import type { Calendar, Location } from './api';
import { INTL_LOCALE, isScheduleDate, type DayLocale } from './day';

/** The shift the server says this specialist still has to settle. */
export type Settle = NonNullable<Calendar['settle']>;

/** A closed window comes back after this long, or at once when the app is opened again. */
export const RETURN_MS = 10 * 60_000;

export const settleKey = (settle: Settle) => `${settle.date}:${settle.staffId}`;

export function windowOpen(state: {
  settle: Settle | null;
  /** The shift whose window was closed less than RETURN_MS ago. */
  closed: string | null;
  /** The day being settled right now. */
  settling: string | undefined;
  /** A checkout or a booking form is being filled in. */
  held: boolean;
}) {
  const { settle, closed, settling, held } = state;
  if (!settle || held || settling === settle.date || !isScheduleDate(settle.date)) return false;
  if (
    typeof settle.staffId !== 'string' ||
    !settle.staffId.trim() ||
    typeof settle.required !== 'boolean'
  )
    return false;
  // A required shift opens even without the count or the sum: the window only leaves them out.
  if (settle.required) return true;
  if (
    !Number.isSafeInteger(settle.missing) ||
    settle.missing < 0 ||
    !Number.isSafeInteger(settle.missingGrosze)
  )
    return false;
  return !settling && closed !== settleKey(settle);
}

type SettlementRules = Pick<Location, 'settlementMode' | 'countCash' | 'controlledAccounting'>;
export type SettlementMode = NonNullable<Location['settlementMode']>;
export const SETTLEMENT_MODES: readonly SettlementMode[] = ['managers', 'reminder', 'required'];

export function settlementMode(location: SettlementRules): SettlementMode {
  return location.settlementMode ?? (location.controlledAccounting ? 'required' : 'managers');
}
export function countsCash(location: SettlementRules) {
  return location.countCash ?? !!location.controlledAccounting;
}

/** "26 grudnia" */
export function monthDay(date: string, locale: DayLocale) {
  if (!isScheduleDate(date)) return '';
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
  }).format(new Date(date));
}
export const shortDate = (date: string) =>
  isScheduleDate(date) ? date.slice(8) + '.' + date.slice(5, 7) : '';
