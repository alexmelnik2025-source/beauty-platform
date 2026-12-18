import { expect, it, jest } from '@jest/globals';
import { parseDeepLink } from '../src/deepLink';
import { mapHeight, mapLayout } from '../src/map';
import { shareSalon } from '../src/share';
import { shareTools } from '../src/screens/shareTools';

jest.mock('../src/config', () => ({ WEB_URL: 'https://booking.example' }));
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));

it.each([
  'https://booking.example\\other/b/studio',
  'https://book\ning.example/b/studio',
  'https://@booking.example/b/studio',
  'beauty-client://visit/expired',
  'beauty-client://voucher/expired',
  'beauty-client://b/%FF',
])('ignores malformed and unsupported routes %s', (url) => {
  expect(parseDeepLink(url)).toBeNull();
});

it('keeps only unambiguous presets on every open', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const base = 'beauty-client://b/studio?staff=' + id + '&service=' + id;
  for (const key of ['staff', 'service']) {
    const link = base + '&' + key + '=' + id.slice(0, -1) + '2';
    const expected = {
      slug: 'studio',
      preset: key === 'staff' ? { serviceId: id } : { staffId: id },
    };
    expect(parseDeepLink(link)).toEqual(expected);
    expect(parseDeepLink(link)).toEqual(expected);
  }
});

it('requests only visible tiles at an exact tile boundary', () => {
  const layout = mapLayout([{ latitude: 0, longitude: 0 }], 512, 512)!;
  expect(layout.tiles).toHaveLength(4);
  expect(layout.tiles.every(({ x, y }) => x < 512 && y < 512)).toBe(true);
});

it.each([280, 350])('keeps a full page of adjacent targets separate at width %i', (width) => {
  const points = Array.from({ length: 50 }, (_, i) => ({
    latitude: 52 + i / 100000,
    longitude: 21,
  }));
  const height = mapHeight(width, points.length);
  const { markers } = mapLayout(points, width, height)!;
  expect(markers.map((m) => m.item)).toEqual(points);
  for (const [i, p] of markers.entries()) {
    expect(Math.min(p.x, p.y, width - p.x, height - p.y)).toBeGreaterThanOrEqual(22);
    expect(
      markers.slice(i + 1).every((q) => Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) >= 44),
    ).toBe(true);
  }
});

const content = {
  title: 'Studio',
  message: 'Visit Studio',
  url: 'https://booking.example/s/studio',
};
it('joins double taps through cancellation and fallback, then allows a fresh attempt', async () => {
  const native = jest
    .fn<() => Promise<{ action: string }>>()
    .mockResolvedValueOnce({ action: 'dismissedAction' })
    .mockRejectedValue(new Error());
  const copy = jest
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue(undefined);
  const tap = () => shareSalon({ ...content }, { native, copy }, 'message');
  expect(await Promise.all([tap(), tap()])).toEqual(['cancelled', 'cancelled']);
  expect(native).toHaveBeenCalledTimes(1);
  expect(copy).not.toHaveBeenCalled();
  expect(await Promise.all([tap(), tap()])).toEqual(['failed', 'failed']);
  expect(copy).toHaveBeenCalledTimes(1);
  expect(await tap()).toBe('copied');
  expect(copy).toHaveBeenLastCalledWith(content.message);
});

it('can still share when a browser blocks access to the clipboard', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const share = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      share,
      get clipboard() {
        throw new Error('Blocked');
      },
    },
  });
  try {
    expect(await shareSalon(content, shareTools())).toBe('shared');
    expect(share).toHaveBeenCalledTimes(1);
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
