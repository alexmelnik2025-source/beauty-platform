import { expect, it, vi } from 'vitest';
import { bookingUrl, type DirectorySalon, type PublicLocation } from '../src/api';
import { pl } from '../src/locales/pl';
import {
  directionsUrl,
  filterSalons,
  nearbyOnly,
  openingRows,
  openStatus,
  salonNow,
  serviceGroups,
} from '../src/salon';
import { shareMessage, shareSalon } from '../src/share';

const entry: DirectorySalon = {
  slug: 'żółć & #1',
  name: 'Łąka & ' + 'Źdźbło '.repeat(32).trimEnd(),
  addressLine: 'Aleja ' + 'Długa '.repeat(40) + '12/3 #4 & 5 + 6?',
  postalCode: '90-001',
  state: null,
  city: 'Łódź',
  languages: ['pl'],
  latitude: null,
  longitude: null,
  currency: 'PLN',
  priceFromGrosze: null,
  priceServiceName: null,
  staffSpeaking: null,
  specialties: [],
  photoUrl: null,
  distanceKm: null,
  rating: null,
  reviewCount: 0,
  timezone: 'Europe/Warsaw',
  todayHours: [],
};
const salon: PublicLocation = {
  ...entry,
  phone: null,
  defaultLocale: 'pl',
  description: null,
  openingHours: [],
  todayHours: { date: '2026-03-28', intervals: [] },
  photos: [],
  wishQuestions: { mood: true, drinks: [], note: true },
  codeChannels: ['email'],
  bookingHorizonDays: 60,
  categories: [{ id: 'hair', name: 'Hair' }],
  services: [],
  voucherOffer: null,
  staff: [],
};
const statusAt = (location: PublicLocation, instant: string) =>
  openStatus(location, salonNow(Date.parse(instant), location.timezone));

it('finds an unlocated salon by words across fields and shows its empty schedule and price list', () => {
  expect(filterSalons([entry], '  ŁÓDŹ\t laka   ZDZBLO  ')).toEqual([entry]);
  expect(nearbyOnly([entry])).toEqual([]);
  expect(serviceGroups(salon)).toEqual([]);
  expect(openingRows(salon, 'pl').map((row) => row.hours)).toEqual(Array(7).fill(null));
  expect(statusAt(salon, '2026-03-28T12:00Z')).toEqual({ kind: 'closed' });
});

it.each([
  [
    '2026-03-28T22:59Z',
    '2026-03-28T23:00Z',
    '2026-03-29T00:59Z',
    '2026-03-29T01:00Z',
    '2026-03-29T01:30Z',
  ],
  [
    '2026-10-24T21:59Z',
    '2026-10-24T22:00Z',
    '2026-10-25T00:30Z',
    '2026-10-25T01:30Z',
    '2026-10-25T02:30Z',
  ],
])(
  'reads a split overnight shift in Warsaw from %s through the clock change',
  (before, midnight, first, second, end) => {
    const saturday = [{ start: '22:00', end: '24:00' }];
    const sunday = [{ start: '00:00', end: '03:30' }];
    const overnight = {
      ...salon,
      openingHours: [
        { weekday: 6, intervals: saturday },
        { weekday: 7, intervals: sunday },
      ],
      todayHours: { date: before.slice(0, 10), intervals: saturday },
    };
    expect(
      openingRows(overnight, 'pl')
        .slice(-2)
        .map((row) => row.hours),
    ).toEqual(['22:00–24:00', '00:00–03:30']);
    expect(statusAt(overnight, before)).toEqual({ kind: 'open', until: '24:00' });
    for (const instant of [midnight, first, second]) {
      expect(statusAt(overnight, instant)).toEqual({ kind: 'open', until: '03:30' });
    }
    expect(statusAt(overnight, end)).toEqual({
      kind: 'opensLater',
      inDays: 6,
      weekday: 6,
      at: '22:00',
    });
  },
);

it.each([
  ['ios', 'daddr'],
  ['android', 'destination'],
  ['web', 'destination'],
])('preserves the full destination on %s', (platform, parameter) => {
  const url = new URL(directionsUrl(entry, platform));
  expect(url.searchParams.get(parameter)).toBe(
    entry.name + ', ' + entry.addressLine + ', 90-001 Łódź',
  );
  expect(url.hash).toBe('');
});

it('copies the same booking link that Poleć includes in the message', async () => {
  const url = bookingUrl('https://example.org/', 'pl', entry.slug);
  expect(new URL(url).pathname).toBe('/pl/b/' + encodeURIComponent(entry.slug));
  const content = shareMessage(pl.salon.shareText, entry.name, url);
  expect(content.message).toContain(entry.name);
  expect(content.message).toContain(url);
  const copy = vi.fn();
  expect(await shareSalon(content, { copy })).toBe('copied');
  expect(copy).toHaveBeenCalledExactlyOnceWith(url);
});
