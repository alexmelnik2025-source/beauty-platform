import type { Calendar, Location } from './api';
import { INTL_LOCALE, type DayLocale } from './day';

/** The shift the server says this specialist still has to settle. */
export type Settle = NonNullable<Calendar['settle']>;

/** A closed window comes back after this long, or at once when the app is opened again. */
export const RETURN_MS = 10 * 60_000;

export type Closed = { key: string; at: number };

export const settleKey = (settle: Settle) => `${settle.date}:${settle.staffId}`;

/** How long until the closed window is due again: 0 — now, null — it was not closed. */
export function returnsIn(settle: Settle, closed: Closed | null, now: number) {
  if (settle.required || !closed || closed.key !== settleKey(settle)) return null;
  // A clock set back must not keep the window away.
  if (now < closed.at) return 0;
  return Math.max(0, closed.at + RETURN_MS - now);
}

export function windowOpen(state: {
  settle: Settle | null;
  closed: Closed | null;
  /** The day being settled right now. */
  settling: string | undefined;
  /** A checkout or a booking form is being filled in. */
  held: boolean;
  now: number;
}) {
  const { settle, closed, settling, held, now } = state;
  if (!settle || held || settling === settle.date) return false;
  if (settle.required) return true;
  return !settling && !returnsIn(settle, closed, now);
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
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
  }).format(new Date(date));
}
export const shortDate = (date: string) => date.slice(8) + '.' + date.slice(5, 7);
