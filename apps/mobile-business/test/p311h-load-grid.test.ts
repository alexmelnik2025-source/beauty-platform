import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { LoadDay } from '../src/calendarLoad';
import { loadThemes } from '../src/colors';
import { addDays } from '../src/day';
import { DICTIONARIES } from '../src/i18n';
import { LoadGrid } from '../src/screens/LoadGrid';

const dimensions = vi.hoisted(() => ({ width: 320, fontScale: 1 }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => dimensions,
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const monday = '2026-12-07';
function grid(count: number, month: string | null, fontScale = 1) {
  dimensions.fontScale = fontScale;
  const days: LoadDay[] = Array.from({ length: count }, (_, i) => ({
    date: addDays(monday, i),
    visits: 0,
    waiting: 0,
    span: null,
    working: 1,
    hours: Array.from({ length: 24 }, (_, h) => ({ working: h === 19 ? 1 : 0, busy: 0 })),
    free: [{ start: 1140, end: 1200 }],
    percent: 0,
  }));
  return renderToStaticMarkup(
    createElement(LoadGrid, {
      days,
      month,
      large: false,
      locale: 'ru',
      w: DICTIONARIES.ru.week,
      today: '2026-12-01',
      timeZone: 'Europe/Warsaw',
      theme: loadThemes.light,
      onOpenDay: vi.fn(),
    }),
  );
}

it('does not report a closed week or zero visits when there are no days', () => {
  expect(grid(0, null)).toBe('');
});

it('keeps the last dates of an incomplete month in the grid', () => {
  const html = grid(9, '2026-12-01');
  expect(html.match(/data-testid="load-day-/g)).toHaveLength(9);
  expect(html).toContain('load-day-2026-12-15');
});

it('splits the week at 200% on 320px even before the header layout callback', () => {
  expect(grid(7, null).match(/>19<\/div>/g)).toHaveLength(1);
  expect(grid(7, null, 2).match(/>19<\/div>/g)).toHaveLength(3);
});
