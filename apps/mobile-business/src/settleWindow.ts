import { dayAndMonth, intlLocale } from './american';
import type { Calendar, Location } from './api';
import { isScheduleDate, type DayLocale } from './day';

/** The shift the server says this specialist still has to settle. */
export type Settle = NonNullable<Calendar['settle']>;

/** A closed window comes back after this long, or at once when the app is opened again. */
export const RETURN_MS = 10 * 60_000;

export const settleKey = (settle: Settle) => `${settle.date}:${settle.staffId}`;

export function validReminder(settle: Settle) {
  return (
    typeof settle.date === 'string' &&
    isScheduleDate(settle.date) &&
    typeof settle.staffId === 'string' &&
    !!settle.staffId.trim() &&
    (settle.required === true ||
      (settle.required === false &&
        Number.isSafeInteger(settle.missing) &&
        settle.missing >= 0 &&
        Number.isSafeInteger(settle.missingGrosze) &&
        settle.missingGrosze >= 0))
  );
}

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
  if (!settle || held || settling === settle.date || !validReminder(settle)) return false;
  // Required shifts remain accessible even without a count or amount.
  return settle.required || (!settling && closed !== settleKey(settle));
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
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
  }).format(new Date(date));
}
export const shortDate = (date: string) => (isScheduleDate(date) ? dayAndMonth(date) : '');
