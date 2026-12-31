import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DirectorySalon } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { OpenNow, subscribeToClock } from '../src/OpenNow';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const t = DICTIONARIES.en;
const opens = (time: string) => fill(t.salon.opensToday, { time });
const until = (time: string) => fill(t.salon.openUntil, { time });
function card(todayHours: DirectorySalon['todayHours'], timezone = 'Europe/Warsaw') {
  return renderToStaticMarkup(
    createElement(OpenNow, { salon: { timezone, todayHours }, locale: 'en', t }),
  );
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([
  ['2026-03-29T00:59Z', '02:15', '02:45', t.salon.closedNow],
  ['2026-03-29T00:59Z', '02:15', '04:00', opens('03:00')],
  ['2026-03-29T00:59Z', '01:15', '02:30', until('03:00')],
  ['2026-10-25T00:55Z', '02:15', '02:45', opens('02:15')],
  ['2026-10-25T01:55Z', '02:15', '02:45', t.salon.closedNow],
  ['2026-10-25T00:55Z', '02:30', '04:00', until('02:00')],
] as const)('announces the next real boundary at %s for %s to %s', (utc, start, end, label) => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(utc));
  expect(card([{ start, end }])).toContain(`aria-label="${label}"`);
});

it('joins shifts separated only by the skipped half hour on Lord Howe Island', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-03T15:29Z'));
  const hours = [
    { start: '01:00', end: '02:00' },
    { start: '02:30', end: '03:00' },
  ];
  expect(card(hours, 'Australia/Lord_Howe')).toContain(until('03:00'));
  clock.mockReturnValue(Date.parse('2026-10-03T15:30Z'));
  expect(card(hours, 'Australia/Lord_Howe')).toContain(until('03:00'));
});

it('keeps hours separate across time zones and waits for a new response at midnight', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-31T22:59Z'));
  const hours = [{ start: '23:00', end: '24:00' }];
  expect(card(hours)).toContain(t.salon.openUntilMidnight);
  expect(card(hours, 'Europe/London')).toContain(opens('23:00'));
  clock.mockReturnValue(Date.parse('2026-12-31T23:00Z'));
  expect(card(hours)).toBe('');
  expect(card(hours, 'Europe/London')).toContain(t.salon.openUntilMidnight);
  expect(card(undefined as unknown as typeof hours)).toBe('');
  expect(card([])).toContain(t.salon.closedNow);
});

it('stops ticking if the last card is replaced during a notification', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-31T22:59:59Z'));
  const next = vi.fn();
  let leave: (() => void) | undefined;
  const stop = subscribeToClock(() => {
    stop();
    leave = subscribeToClock(next);
  });
  try {
    vi.advanceTimersByTime(1000);
    leave?.();
    expect(next).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    stop();
    leave?.();
  }
});
