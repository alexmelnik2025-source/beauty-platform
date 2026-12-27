import { expect, it } from 'vitest';
import type { Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import {
  countsCash,
  monthDay,
  RETURN_MS,
  returnsIn,
  settlementMode,
  settleKey,
  windowOpen,
  type Settle,
} from '../src/settleWindow';

const settle: Settle = {
  date: '2026-12-26',
  staffId: 'a',
  required: false,
  missing: 13,
  missingGrosze: 104000,
};
const required = { ...settle, required: true };
const idle = { settle, closed: null, settling: undefined, held: false, now: 0 };

it('is shown once the server names an unsettled shift', () => {
  expect(windowOpen(idle)).toBe(true);
  expect(windowOpen({ ...idle, settle: null })).toBe(false);
});

it('comes back ten minutes after it was closed', () => {
  const closed = { key: settleKey(settle), at: 1000 };
  expect(windowOpen({ ...idle, closed, now: 1000 })).toBe(false);
  expect(returnsIn(settle, closed, 1000)).toBe(RETURN_MS);
  expect(windowOpen({ ...idle, closed, now: 999 + RETURN_MS })).toBe(false);
  expect(windowOpen({ ...idle, closed, now: 1000 + RETURN_MS })).toBe(true);
  // The clock of the phone was set back.
  expect(windowOpen({ ...idle, closed, now: 0 })).toBe(true);
});

it('closing one day does not hide another', () => {
  const closed = { key: settleKey({ ...settle, date: '2026-12-25' }), at: 0 };
  expect(windowOpen({ ...idle, closed })).toBe(true);
});

it('a required window ignores an earlier closing', () => {
  const closed = { key: settleKey(settle), at: 0 };
  expect(windowOpen({ ...idle, settle: required, closed })).toBe(true);
});

it.each([settle, required])('waits for a checkout or a booking form (required: $required)', (s) => {
  expect(windowOpen({ ...idle, settle: s, held: true })).toBe(false);
});

it('does not cover the settling itself, but another day is no way around a required one', () => {
  expect(windowOpen({ ...idle, settle: required, settling: settle.date })).toBe(false);
  expect(windowOpen({ ...idle, settle: required, settling: '2026-12-20' })).toBe(true);
  expect(windowOpen({ ...idle, settling: '2026-12-20' })).toBe(false);
});

it('reads a server that still knows only the two-way setting', () => {
  const old = (controlledAccounting: boolean) => ({ controlledAccounting }) as Location;
  expect([settlementMode(old(true)), countsCash(old(true))]).toEqual(['required', true]);
  expect([settlementMode(old(false)), countsCash(old(false))]).toEqual(['managers', false]);
  const location = { settlementMode: 'reminder', countCash: false, controlledAccounting: true };
  expect(settlementMode(location as Location)).toBe('reminder');
  expect(countsCash(location as Location)).toBe(false);
});

it('names the day in the language of the app and has every text in four languages', () => {
  expect(monthDay('2026-12-26', 'ru')).toBe('26 декабря');
  expect(monthDay('2026-12-26', 'pl')).toBe('26 grudnia');
  const keys = Object.keys(DICTIONARIES.pl.reminder).sort();
  for (const { reminder, accounting } of Object.values(DICTIONARIES)) {
    expect(Object.keys(reminder).sort()).toEqual(keys);
    for (const text of Object.values({ ...reminder, ...accounting })) expect(text).toBeTruthy();
  }
});
