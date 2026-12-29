import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { OpenNow } from '../src/OpenNow';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

type Hours = { start: string; end: string }[];
function card(todayHours: Hours, timezone = 'Asia/Tokyo', locale: (typeof LOCALES)[number] = 'pl') {
  return renderToStaticMarkup(
    createElement(OpenNow, { salon: { timezone, todayHours }, locale, t: DICTIONARIES[locale] }),
  );
}
afterEach(() => vi.restoreAllMocks());

it.each(LOCALES)(
  'keeps yesterday’s hours hidden on remount until fresh data arrives (%s)',
  (locale) => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-28T14:59:59Z'));
    const hours = [{ start: '00:00', end: '24:00' }];
    const t = DICTIONARIES[locale].salon;
    expect(card(hours, 'Asia/Tokyo', locale)).toContain(t.openUntilMidnight);
    clock.mockReturnValue(Date.parse('2026-12-28T15:00:00Z'));
    expect(card(hours, 'Asia/Tokyo', locale)).toBe('');
    expect(card([], 'Asia/Tokyo', locale)).toContain(t.closedNow);
    expect(card([...hours], 'Asia/Tokyo', locale)).toContain(t.openUntilMidnight);
  },
);

it.each(['Unknown/Zone', undefined])('omits status for an unusable timezone %s', (timezone) => {
  expect(
    renderToStaticMarkup(
      createElement(OpenNow, {
        salon: { timezone: timezone as string, todayHours: [] },
        locale: 'pl',
        t: DICTIONARIES.pl,
      }),
    ),
  ).toBe('');
});

it('distinguishes missing hours from a confirmed day off', () => {
  expect(card(undefined as unknown as Hours)).toBe('');
  expect(card([])).toContain(DICTIONARIES.pl.salon.closedNow);
});
