import { afterEach, expect, it, vi } from 'vitest';
import { pickupSchedule, refreshGuest, type Ticket } from '../src/screens/pickupOrder';
import { pickupMessage } from '../src/screens/pickupWords';

vi.mock('../src/config', () => ({ API_URL: '' }));
vi.mock('../src/storage', () => ({ tokenStore: {} }));
afterEach(() => {
  vi.unstubAllGlobals();
});

const timezone = 'Europe/Warsaw';
const midnight = { time: '00:00', pickupAt: '2026-12-31T23:00:00Z' };
const day = { date: '2027-01-01', slots: [midnight] };
const order = {
  pickupAt: midnight.pickupAt,
  pickupTimezone: timezone,
  statusToken: 'guest',
} as Ticket;

function schedule(body: unknown) {
  vi.stubGlobal('fetch', async () => Response.json(body));
  return pickupSchedule('studio', new AbortController().signal);
}

it.each([
  null,
  {},
  { days: [day] },
  { timezone, days: [{ date: day.date }] },
  { timezone, days: [{ ...day, slots: [null] }] },
  { timezone, days: [{ ...day, date: '2026-12-31' }] },
  { timezone, days: [{ ...day, slots: [{ ...midnight, pickupAt: '2027-01-01T00:00:00' }] }] },
  {
    timezone,
    days: [{ date: '2027-03-28', slots: [{ time: '02:15', pickupAt: '2027-03-28T01:15:00Z' }] }],
  },
])('rejects unusable pickup schedule %# before rendering', async (body) => {
  await expect(schedule(body)).rejects.toMatchObject({ status: 502 });
});

it('keeps empty schedules, salon midnight and the second occurrence of a repeated hour', async () => {
  for (const days of [
    [],
    [day, { date: '2027-10-31', slots: [{ time: '02:15', pickupAt: '2027-10-31T01:15:00Z' }] }],
  ]) {
    await expect(schedule({ timezone, days })).resolves.toEqual({ timezone, days });
  }
});

it.each([
  ['pl', '1 stycznia', 'min'],
  ['en', '1 January', 'min'],
  ['uk', '1 січня', 'хв'],
  ['ru', '1 января', 'мин'],
] as const)('uses the salon date and localized margin in %s', (locale, date, unit) => {
  const message = pickupMessage(order, locale);
  expect(message).toContain(date);
  expect(message).toContain('00:00 (±15 ' + unit + ')');
});

it.each([{ pickupTimezone: 'Nowhere/City' }, { pickupAt: '2027-02-30T00:00:00Z' }])(
  'omits an unusable confirmation %#',
  (invalid) => {
    expect(pickupMessage({ ...order, ...invalid }, 'ru')).toBe('');
  },
);

it('refreshes the guest pickup instant together with its salon timezone', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      status: 'ready',
      pickupAt: '2026-12-31T22:00:00Z',
      pickupTimezone: 'Europe/Kyiv',
    }),
  );
  const updated = await refreshGuest(order, new AbortController().signal);
  expect(pickupMessage(updated, 'en')).toContain('1 January around 00:00');
});

it('keeps the guest pickup time when the response only updates status', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ status: 'ready' }));
  const updated = await refreshGuest(order, new AbortController().signal);
  expect(updated).toMatchObject({ ...order, status: 'ready' });
});
