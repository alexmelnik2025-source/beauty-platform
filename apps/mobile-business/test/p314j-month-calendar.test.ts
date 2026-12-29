import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { Locale } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MonthCalendar } from '../src/screens/MonthCalendar';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

function calendar(month: string, locale: Locale = 'pl') {
  return renderToStaticMarkup(
    createElement(MonthCalendar, {
      month,
      min: '2026-01-01',
      from: null,
      to: null,
      locale,
      t: DICTIONARIES[locale],
      disabled: false,
      onMonth: vi.fn(),
      onPick: vi.fn(),
    }),
  );
}

it.each(['pl', 'en', 'uk', 'ru'] as const)('announces the year on the leap day in %s', (locale) => {
  const html = calendar('2028-02-01', locale);
  const day = html.match(/<[^>]*data-testid="pick-2028-02-29"[^>]*>/)?.[0];
  expect(day).toMatch(/aria-label="[^"]*2028[^"]*"/);
});

it('stops at the last month accepted by the schedule', () => {
  const next = (month: string) =>
    calendar(month)
      .split('<')
      .find((tag) => tag.includes('aria-label="' + DICTIONARIES.pl.day.nextMonth + '"'));
  expect(next('9000-11-01')).not.toContain('aria-disabled="true"');
  expect(next('9000-12-01')).toContain('aria-disabled="true"');
});

it.each(['2027-03', '2027-10'])(
  'keeps every date once across Warsaw clock changes in %s',
  (month) => {
    const html = calendar(month + '-01');
    expect(Array.from(html.matchAll(/data-testid="pick-([^"]+)"/g), (match) => match[1])).toEqual(
      Array.from({ length: 31 }, (_, i) => month + '-' + String(i + 1).padStart(2, '0')),
    );
  },
);
