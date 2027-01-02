import { describe, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { shortDay } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { canTake, timesForClient } from '../src/myWaitlist';
import { encodeQr } from '../src/qr';
import { bookingLinks } from '../src/share';
import { visitCount } from '../src/screens/calendarHeaderWords';
import { encodeQr as cabinetQr } from '../../web/lib/qr';
import { parseDeepLink } from '../../mobile-client/src/deepLink';

// The client app reads its address from the platform.
vi.mock('react-native', () => vi.importActual('react-native-web'));

const STAFF = '0190a1b2-0000-7000-8000-00000000abcd';

/** Reads the text back from the modules: the way a scanner does it, without error correction. */
function decode(text: string): string {
  const qr = encodeQr(text);
  const { size, version } = qr;
  const dark = (x: number, y: number) => qr.isDark(x, y);
  // Format information next to the top left finder: level (2 bits) and mask (3 bits).
  const format = [0, 1, 2, 3, 4].reduce((bits, x) => (bits << 1) | Number(dark(x, 8)), 0) ^ 0b10101;
  expect(format >> 3).toBe(0b00); // level M
  const mask = format & 7;
  const masks: ((x: number, y: number) => boolean)[] = [
    (x, y) => (x + y) % 2 === 0,
    (_, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  // One alignment square in versions 2–6; the links here fit into them.
  expect(version).toBeGreaterThanOrEqual(2);
  expect(version).toBeLessThanOrEqual(6);
  const centre = size - 7;
  const reserved = (x: number, y: number) =>
    (x < 9 && y < 9) ||
    (x >= size - 8 && y < 9) ||
    (x < 9 && y >= size - 8) ||
    x === 6 ||
    y === 6 ||
    (Math.abs(x - centre) <= 2 && Math.abs(y - centre) <= 2);
  const bits: number[] = [];
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i++) {
      const y = up ? size - 1 - i : i;
      for (const x of [right, right - 1])
        if (!reserved(x, y)) bits.push(Number(dark(x, y) !== masks[mask]!(x, y)));
    }
    up = !up;
  }
  const words = Array.from({ length: Math.floor(bits.length / 8) }, (_, i) =>
    bits.slice(i * 8, i * 8 + 8).reduce((byte, bit) => (byte << 1) | bit, 0),
  );
  // Level M, versions 2–6: equal blocks with this many data bytes each, interleaved.
  const [blocks, perBlock] = (
    { 2: [1, 28], 3: [1, 44], 4: [2, 32], 5: [2, 43], 6: [4, 27] } as Record<
      number,
      [number, number]
    >
  )[version]!;
  const data = Array.from({ length: blocks }, (_, block) =>
    Array.from({ length: perBlock }, (_, i) => words[i * blocks + block]!),
  ).flat();
  const stream = data.map((byte) => byte.toString(2).padStart(8, '0')).join('');
  expect(stream.slice(0, 4)).toBe('0100'); // bytes
  const length = parseInt(stream.slice(4, 12), 2);
  return Buffer.from(
    Array.from({ length }, (_, i) => parseInt(stream.slice(12 + i * 8, 20 + i * 8), 2)),
  ).toString('utf8');
}

describe('my booking link', () => {
  it.each(['https://sharm.example', 'https://app.example.com/'])(
    'the code holds exactly the link that opens booking with this specialist (%s)',
    (web) => {
      const link = bookingLinks(web, { slug: 'gestalt', defaultLocale: 'pl' })!.staffQr(STAFF);
      expect(link).toBe(`${web.replace(/\/$/, '')}/s/gestalt?utm_source=qr&staff=${STAFF}`);
      expect(decode(link)).toBe(link);
      const ours = encodeQr(link);
      const cabinet = cabinetQr(link);
      expect(ours.size).toBe(cabinet.size);
      for (let y = 0; y < ours.size; y++)
        for (let x = 0; x < ours.size; x++) expect(ours.isDark(x, y)).toBe(cabinet.isDark(x, y));
    },
  );

  it('a specialist’s own link is short, and its code holds exactly that link', () => {
    const links = bookingLinks('https://app.example.com/', {
      slug: 'gestalt',
      defaultLocale: 'pl',
    })!;
    const link = links.staffPage({ id: STAFF, handle: 'nazar' });
    expect(link).toBe('https://app.example.com/s/gestalt/nazar');
    expect(decode(link)).toBe(link);
    // No short name yet, or one that is the salon's own page: the id, which always works.
    for (const handle of [undefined, null, '', 'privacy', 'regulamin', 'a/b'])
      expect(links.staffPage({ id: STAFF, handle })).toBe(
        `https://app.example.com/s/gestalt/${STAFF}`,
      );
    expect(links.staffPage({ id: ' ', handle: 'nazar' })).toBe('');
  });

  it('opens the client app with the same specialist', () => {
    expect(parseDeepLink(`beauty-client://s/gestalt?utm_source=qr&staff=${STAFF}`)).toEqual({
      slug: 'gestalt',
      preset: { staffId: STAFF },
    });
  });
});

describe('clients waiting for me', () => {
  const times = ['11:45', '12:00', '14:15', '14:30'].map((time) => ({ time }));
  it('offers only times that fit the hours the client asked for', () => {
    expect(timesForClient(times, { windowFrom: '12:00', windowTo: '15:00' }, 45)).toEqual([
      { time: '12:00' },
      { time: '14:15' },
    ]);
    expect(timesForClient(times, { windowFrom: null, windowTo: null }, 45)).toEqual(times);
  });
  it('cannot take a client with an open offer or without a phone', () => {
    expect(canTake({ status: 'waiting', needsPhone: false })).toBe(true);
    expect(canTake({ status: 'notified', needsPhone: false })).toBe(true);
    expect(canTake({ status: 'offered', needsPhone: false })).toBe(false);
    expect(canTake({ status: 'waiting', needsPhone: true })).toBe(false);
  });
});

it('asks only for the specialist’s own lists, by name and page', async () => {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    urls.push(url);
    return url.endsWith('/refresh')
      ? Response.json({ accessToken: 'a', refreshToken: 'r' })
      : Response.json({ items: [], total: 0 });
  });
  const api = new BusinessApi('', { get: async () => 'r', set: async () => {} });
  await api.myClients('org', 'loc', { search: 'Łu & Co', limit: 30, offset: 60 });
  await api.myClients('org', 'loc', { search: '', limit: 30, offset: 0 });
  await api.myWaitlist('org', 'loc');
  const base = '/v1/organizations/org/locations/loc';
  expect(urls.filter((url) => url.includes('/locations/'))).toEqual([
    `${base}/my-clients?search=%C5%81u+%26+Co&limit=30&offset=60`,
    `${base}/my-clients?limit=30&offset=0`,
    `${base}/waitlist/mine`,
  ]);
  vi.unstubAllGlobals();
});

it('writes counts and dates in every language', () => {
  expect([1, 2, 5, 12, 21, 22].map((n) => visitCount(n, 'ru'))).toEqual([
    '1 визит',
    '2 визита',
    '5 визитов',
    '12 визитов',
    '21 визит',
    '22 визита',
  ]);
  const now = new Date('2026-12-26T12:00:00Z');
  expect(shortDay('2026-12-20T10:00:00Z', 'Europe/Warsaw', 'ru', now)).toBe('20 декабря');
  expect(shortDay('2025-12-20T10:00:00Z', 'Europe/Warsaw', 'pl', now)).toBe('20 grudnia 2025');
  // The salon's day, not the phone's.
  expect(shortDay('2026-12-19T23:30:00Z', 'Europe/Warsaw', 'en', now)).toMatch(/20/);
  for (const locale of LOCALES) {
    const words = DICTIONARIES[locale].mySpace;
    for (const key of ['last', 'since'] as const) expect(words[key]).toContain('{date}');
    for (const slot of ['{name}', '{date}', '{time}']) expect(words.booked).toContain(slot);
  }
});
