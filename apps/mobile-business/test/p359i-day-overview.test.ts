import { createElement, type ComponentProps, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { Calendar } from '../src/api';
import { todayIn, visitsOfDay } from '../src/day';
import { pl } from '../src/locales/pl';
import { DayOverview } from '../src/screens/DayOverview';

vi.mock('react-native', async () => {
  const web = await vi.importActual<typeof import('react-native')>('react-native-web');
  return {
    ...web,
    // Keep layout rules inline so the rendered metric row can be inspected.
    StyleSheet: { ...web.StyleSheet, create: (styles: object) => styles },
    useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  };
});
vi.mock('../src/screens/TillCloseSection', () => ({}));
vi.mock('../src/screens/WaitlistSection', () => ({}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const timezone = 'Europe/Warsaw';
const date = '2027-12-31';
const missed = {
  id: 'missed',
  status: 'no_show',
  date,
  time: '23:45',
  start: '2027-12-31T22:45Z',
  end: '2027-12-31T23:15Z',
  customer: { id: 'a', name: 'Ada', phone: null, email: null, birthdayToday: false },
  priceGrosze: 2500,
  discountGrosze: 0,
} as const;
const cancelled = {
  ...missed,
  id: 'cancelled',
  status: 'cancelled',
  customer: { ...missed.customer, id: 'b', name: 'Ola' },
  priceGrosze: 99900,
} as const;
const completed = {
  ...missed,
  id: 'done',
  status: 'completed',
  time: '22:00',
  start: '2027-12-31T21:00Z',
  end: '2027-12-31T21:30Z',
  priceGrosze: 5050,
  discountGrosze: 100,
} as const;

function renderDay(appointments: Partial<Calendar['appointments'][number]>[], day = date) {
  const calendar: Calendar = {
    location: { id: 'l', name: 'Salon', timezone, currency: 'PLN', slotStepMinutes: 15 },
    from: day,
    to: day,
    timeOff: [],
    blocks: [],
    staff: [],
    appointments: appointments as Calendar['appointments'],
  };
  const props = {
    calendar,
    salon: { role: 'owner' },
    date: day,
    today: day,
    t: pl,
    locale: 'pl',
    canWait: false,
    canReport: true,
    ownDay: false,
    mineId: null,
  } as ComponentProps<typeof DayOverview>;
  const html = renderToStaticMarkup(createElement(DayOverview, props));
  return { html, visits: visitsOfDay(calendar, day) };
}

it.each([
  { kind: 'an empty day', appointments: [] },
  { kind: 'a cancelled-only day', appointments: [cancelled] },
])('renders zero progress and no openings for $kind', ({ appointments }) => {
  const { html, visits } = renderDay(appointments);
  expect(visits).toEqual([]);
  expect(html).toContain(pl.day.visits + ' (0)');
  expect(html).toContain(pl.clients.open + ' (0)');
  expect(html).toContain('Przyszło 0 z 0 · zarobione ~0,00 zł');
  expect(html).toContain('width:0%');
  expect(html).toContain('0 · ' + pl.day.windows);
  expect(html).not.toMatch(/NaN|Infinity|999,00/);
});

it('keeps a no-show in the starting day count but out of attendance and earnings across midnight', () => {
  const appointments = [missed, cancelled, completed];
  const { html, visits } = renderDay(
    appointments,
    todayIn(timezone, new Date('2027-12-31T22:59:59Z')),
  );
  expect(visits).toMatchObject([
    { id: 'done' },
    { id: 'missed', status: 'no_show', start: '23:45', end: '00:15' },
  ]);
  expect(html).toContain(pl.day.visits + ' (2)');
  expect(html).toContain(pl.clients.open + ' (1)');
  expect(html).toContain('Przyszło 1 z 2 · zarobione ~49,50 zł');
  expect(html).toContain('width:50%');
  const next = renderDay(appointments, todayIn(timezone, new Date('2027-12-31T23:00Z')));
  expect(next.visits).toEqual([]);
  expect(next.html).toContain('Przyszło 0 z 0 · zarobione ~0,00 zł');
});

it('keeps an anonymous visit but hides both partial totals if one price is unavailable', () => {
  const { visits, html } = renderDay([completed, { ...missed, customer: null, priceGrosze: null }]);
  expect(visits[1]).toMatchObject({
    customer: null,
    phone: null,
    staffId: null,
    service: '—',
    birthday: false,
  });
  expect(html).toContain(pl.clients.open + ' (1)');
  expect(html).toContain('Przyszło 1 z 2');
  expect(html).not.toContain(pl.day.ifAll);
  expect(html).not.toMatch(/zarobione|\d\s*zł/);
});

it('allows the forecast to wrap at 320px and hides only earnings for an unknown discount', () => {
  const { html } = renderDay([{ ...completed, discountGrosze: null }]);
  expect(html).toContain(pl.day.ifAll + ' (~50,50 zł)');
  expect(html).toContain('Przyszło 1 z 1');
  expect(html).not.toContain('zarobione');
  const metrics = html.split(pl.day.visits)[0];
  expect(metrics).toContain('flex-wrap:wrap');
  expect(html).toContain('flex-basis:168px');
});
