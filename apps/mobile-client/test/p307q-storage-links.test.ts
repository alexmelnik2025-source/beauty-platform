import { afterEach, expect, it, vi } from 'vitest';
import { parseDeepLink, marketCardLink } from '../src/deepLink';
import { marketRequests, catalogLanguagesStore } from '../src/storage';

const secure = vi.hoisted(() => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));
vi.mock('expo-secure-store', () => secure);
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../src/config', () => ({ WEB_URL: 'https://booking.example' }));
afterEach(() => vi.resetAllMocks());

const service = 'ad16899c-f9d2-48e9-83bf-678f915e38da';
const staff = '850e4ebb-60f6-4953-94d2-96df44186aa7';

it('matches uppercase booking IDs to the lowercase IDs in the salon catalogue', () => {
  expect(
    parseDeepLink(
      `beauty-client://b/studio?service=${service.toUpperCase()}&staff=${staff.toUpperCase()}`,
    ),
  ).toEqual({ slug: 'studio', preset: { serviceId: service, staffId: staff } });
});

it.each(['exp://bad host', 'exps://localhost:abc'])(
  'ignores malformed Expo addresses on both routes: %s',
  (base) => {
    expect(parseDeepLink(base + '/--/b/studio')).toBeNull();
    expect(marketCardLink(base + '/--/market/products/' + service)).toBeUndefined();
  },
);

it('does not restore a stale order after a failed replacement or removal', async () => {
  const order = { personId: 'client', key: 'new', version: '2', locale: 'pl' } as const;
  secure.getItemAsync.mockResolvedValue(JSON.stringify({ ...order, key: 'old' }));
  secure.setItemAsync.mockRejectedValueOnce(new Error('Full'));
  await marketRequests.order.set(order);
  expect(await marketRequests.order.get('other')).toBeUndefined();
  expect(await marketRequests.order.get('client')).toEqual(order);
  await marketRequests.order.set(order);
  secure.deleteItemAsync.mockRejectedValueOnce(new Error('Unavailable'));
  await marketRequests.order.set(null);
  expect(await marketRequests.order.get('client')).toBeUndefined();
  await marketRequests.order.set(null);
  secure.getItemAsync.mockResolvedValue(JSON.stringify(order));
  expect(await marketRequests.order.get('client')).toEqual(order);
});

it('keeps the latest language selection after a failed save and a slow retry', async () => {
  let stored = '[]';
  secure.getItemAsync.mockImplementation(async () => stored);
  secure.setItemAsync
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockImplementation(async (_key, value: string) => {
      if (value === '["pl"]') await new Promise((resolve) => setTimeout(resolve, 10));
      stored = value;
    });
  await catalogLanguagesStore.set(['en']);
  await Promise.all([catalogLanguagesStore.set(['pl']), catalogLanguagesStore.set(['uk'])]);
  expect(await catalogLanguagesStore.get()).toEqual(['uk']);
});
