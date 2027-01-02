import { afterEach, expect, it, vi } from 'vitest';
import { marketCardLink, parseDeepLink } from '../src/deepLink';
import { shareTools } from '../src/screens/shareTools';
import { shareMessage, shareSalon } from '../src/share';

vi.mock('../src/config', () => ({ WEB_URL: 'https://booking.example' }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
const salon = shareMessage('{name} {url}', 'Studio', 'https://booking.example/s/studio');

afterEach(() => vi.unstubAllGlobals());

it.each([
  'https://booking.example:8443',
  'https://booking.example@other.example',
  'https://other.example@booking.example',
  'https://booking.example\\other.example',
  'https://booking.example:bad',
  'https://book\ning.example',
])('rejects invalid or foreign addresses for both routes (%s)', (origin) => {
  expect(parseDeepLink(origin + '/pl/b/studio')).toBeNull();
  expect(marketCardLink(origin + '/market/products/' + id)).toBeUndefined();
});

it('accepts a default port and ignores empty tracking parameters', () => {
  expect(marketCardLink('https://booking.example:443/market/products/' + id + '?utm_source=')).toBe(
    id,
  );
});

it.each([
  ['service&staff=', {}],
  // Only a specialist is known: their own page opens (N21).
  ['service=&staff=' + id, { specialist: id }],
  ['service=' + id + '&staff=+', { preset: { serviceId: id } }],
  ['service=&%73ervice=' + id + '&staff=' + id, { specialist: id }],
])('keeps only unambiguous nonempty presets for %s', (query, found) => {
  expect(parseDeepLink(salon.url + '?' + query)).toEqual({ slug: 'studio', ...found });
});

it('reports failure when both browser APIs are blocked', async () => {
  vi.stubGlobal('navigator', {
    get share() {
      throw new Error('Access denied');
    },
    get clipboard() {
      throw new Error('Access denied');
    },
  });
  await expect(shareSalon(salon, shareTools())).resolves.toBe('failed');
});

it('can cancel the menu even when reading the clipboard method is blocked', async () => {
  const share = vi.fn().mockRejectedValue({ name: 'AbortError' });
  vi.stubGlobal('navigator', {
    share,
    clipboard: {
      get writeText() {
        throw new Error('Access denied');
      },
    },
  });
  await expect(shareSalon(salon, shareTools())).resolves.toBe('cancelled');
  expect(share).toHaveBeenCalledOnce();
});

it('never copies a competing message while the browser menu is open and allows retry after cancellation', async () => {
  const writeText = vi.fn();
  const share = vi
    .fn()
    .mockRejectedValueOnce({ name: 'AbortError' })
    .mockRejectedValueOnce({ name: 'InvalidStateError' });
  vi.stubGlobal('navigator', { share, clipboard: { writeText } });
  const voucher = shareMessage('{name}', 'Gift code', '');
  const first = shareSalon(salon, shareTools());
  expect(shareSalon(salon, shareTools())).toBe(first);
  const second = shareSalon(voucher, shareTools(), 'message');
  await expect(Promise.all([first, second])).resolves.toEqual(['cancelled', 'cancelled']);
  expect(share).toHaveBeenCalledOnce();
  expect(writeText).not.toHaveBeenCalled();
  share.mockReset().mockResolvedValue(undefined);
  await expect(shareSalon(voucher, shareTools(), 'message')).resolves.toBe('shared');
  expect(share).toHaveBeenCalledExactlyOnceWith({ title: voucher.title, text: voucher.message });
});
