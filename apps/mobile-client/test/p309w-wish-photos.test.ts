import { useEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type Hold, type VisitPhoto, type VisitPhotoList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VisitPhotos, WishPhotosPicker } from '../src/WishPhotosPicker';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async () => ({
    canceled: false,
    assets: [{ uri: 'local', file: new File(['data'], 'photo.png', { type: 'image/png' }) }],
  }),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useRef: (current: unknown) => ({ current }),
  useEffect: vi.fn(),
  useState: vi.fn(),
}));

const t = DICTIONARIES.pl;
const hold = { holdId: 'hold', holdToken: 'token' } as Hold;
const update = vi.fn();
const retryable = { message: t.error.network, retry: expect.any(Function) };
function client() {
  return new ClientApi('', { get: vi.fn(), set: vi.fn() });
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(useState).mockImplementation((initial?: unknown) => [initial, update]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('rejects a missing hold list before caching and accepts an empty list on retry', async () => {
  const api = client();
  const read = vi
    .spyOn(api, 'holdPhotos')
    .mockResolvedValueOnce({} as VisitPhotoList)
    .mockResolvedValue({ items: [], deleteAfter: null });
  const load = async () => {
    WishPhotosPicker({ t, api, hold });
    vi.mocked(useEffect).mock.calls.at(-1)![0]();
    await vi.advanceTimersByTimeAsync(0);
  };
  await load();
  expect(update).toHaveBeenCalledWith(retryable);
  expect(update).not.toHaveBeenCalledWith(true);
  update.mock.calls[0]![0].retry();
  await load();
  expect(read).toHaveBeenCalledTimes(2);
  expect(update).toHaveBeenCalledWith([]);
  expect(update).toHaveBeenCalledWith(true);
});

it('offers retry instead of rendering a visit photo without a URL', async () => {
  const api = client();
  vi.spyOn(api, 'visitPhotos').mockResolvedValue({
    items: [{ id: 'one' } as VisitPhoto],
    deleteAfter: null,
  });
  const card = VisitPhotos({
    t,
    api,
    locale: 'pl',
    visit: { id: 'visit', timezone: 'UTC', canChangeWishes: true },
  });
  card.type(card.props);
  vi.mocked(useEffect).mock.calls.at(-1)![0]();
  await vi.advanceTimersByTimeAsync(0);
  expect(update).toHaveBeenCalledWith(retryable);
});

it('keeps the selected photo after an incomplete POST and reconciles before retrying', async () => {
  const api = client();
  const saved = { id: 'one', url: '/photo' } as VisitPhoto;
  const read = vi.spyOn(api, 'holdPhotos').mockResolvedValue({ items: [saved], deleteAfter: null });
  const post = vi
    .spyOn(ClientApi.prototype, 'addHoldPhoto')
    .mockResolvedValue({ url: '/photo' } as VisitPhoto);
  // Start with the initial list already loaded.
  let busyInitialized = false;
  vi.mocked(useState).mockImplementation((initial?: unknown) => {
    if (initial !== false) return [initial, update];
    const loaded = busyInitialized;
    busyInitialized = true;
    return [loaded, update];
  });
  const view = WishPhotosPicker({ t, api, hold });
  const button = view.props.children.at(-1).props.children.at(-1);
  button.props.onPress();
  await vi.advanceTimersByTimeAsync(0);
  expect(update).toHaveBeenCalledWith({
    asset: expect.objectContaining({ uri: 'local' }),
    failure: retryable,
  });
  update.mock.calls.find(([value]) => value?.failure)![0].failure.retry();
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledOnce();
  expect(update).toHaveBeenCalledWith([saved]);
  expect(post).toHaveBeenCalledOnce();
});
