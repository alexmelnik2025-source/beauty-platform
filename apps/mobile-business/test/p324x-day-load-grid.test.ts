import { createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Calendar } from '../src/api';
import type { LoadDay } from '../src/calendarLoad';
import { loadThemes } from '../src/colors';
import { addDays, staffOfDay, todayIn, visitsOfDay } from '../src/day';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { LoadGrid } from '../src/screens/LoadGrid';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const timezone = 'Europe/Warsaw';
const date = '2027-01-01';
const midnight = new Date('2026-12-31T23:00:00Z');
afterEach(() => {
  vi.useRealTimers();
});

it.each([undefined, { name: 'Cut' }])(
  'keeps a midnight visit without local time (service %j)',
  (service) => {
    const calendar = {
      location: { timezone },
      appointments: [
        {
          id: 'a',
          service,
          date,
          status: 'confirmed',
          start: midnight.toISOString(),
          end: '2026-12-31T23:30Z',
        },
      ],
    } as unknown as Calendar;
    expect(todayIn(timezone, midnight)).toBe(date);
    expect(visitsOfDay(calendar, '2026-12-31')).toEqual([]);
    expect(visitsOfDay(calendar, date)).toMatchObject([
      { id: 'a', start: '00:00', end: '00:30', service: service?.name ?? '—' },
    ]);
  },
);

it('treats omitted lists as empty', () => {
  const calendar = { location: { timezone } } as Calendar;
  expect(visitsOfDay(calendar, date)).toEqual([]);
  expect(staffOfDay(calendar, date)).toEqual([]);
});

it('keeps scheduled staff when another specialist has no days', () => {
  const calendar = {
    staff: [
      { id: 'off' },
      {
        id: 'on',
        displayName: 'Ola',
        days: [{ date, intervals: [{ start: '00:00', end: '01:00' }] }],
      },
    ],
  } as unknown as Calendar;
  expect(staffOfDay(calendar, date)).toEqual([{ name: 'Ola', hours: '00:00–01:00' }]);
});

function day(index: number): LoadDay {
  return {
    date: addDays(date, index),
    visits: 0,
    waiting: 0,
    span: null,
    working: 0,
    percent: null,
    hours: Array.from({ length: 24 }, () => ({ working: 0, busy: 0 })),
    free: [],
  };
}
function grid(days: LoadDay[], locale: keyof typeof DICTIONARIES = 'en') {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(midnight);
  return renderToStaticMarkup(
    createElement(LoadGrid, {
      days,
      month: null,
      large: false,
      locale,
      w: DICTIONARIES[locale].week,
      today: date,
      timeZone: timezone,
      theme: loadThemes.light,
      onOpenDay: vi.fn(),
    }),
  );
}

it('shows a closed day without hour buttons or suggested openings', () => {
  const html = grid([day(0)]);
  expect(html).toContain(DICTIONARIES.en.week.closed);
  expect(html).toContain(DICTIONARIES.en.week.noSlots);
  expect(html).not.toContain('load-' + date + '-');
});

it('omits empty hour axes for a partial week at 320px and 200%', () => {
  const first = day(0);
  first.hours[19] = { working: 1, busy: 1 };
  expect(grid([{ ...first, working: 1, percent: 100 }]).match(/>19<\/div>/g)).toHaveLength(1);
});

it.each(LOCALES)(
  'keeps midnight and large staff counts accessible across all groups in %s',
  (locale) => {
    const days = Array.from({ length: 7 }, (_, i) => day(i));
    for (const d of days) {
      d.working = 125;
      d.percent = 80;
      d.hours[0] = { working: 125, busy: 100 };
      d.free = [{ start: 0, end: 60 }];
    }
    const html = grid(days, locale);
    const label = '00:00, ' + fill(DICTIONARIES[locale].week.busy, { busy: '100', total: '125' });
    expect(html.split(label)).toHaveLength(8);
    expect(html).toContain('00:00–01:00');
    for (const d of days) expect(html).toContain('data-testid="load-' + d.date + '-0"');
  },
);
