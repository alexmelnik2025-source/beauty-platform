import { launchImageLibraryAsync } from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type Hold, type VisitPhoto, type VisitPhotoList } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { WishPhotosPicker } from '../src/WishPhotosPicker';

vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: vi.fn() }));
const refs: { current: unknown }[] = [];
let refIndex = 0;
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useState: vi.fn(react.useState),
    useEffect: vi.fn(),
    useRef: (current: unknown) => (refs[refIndex++] ??= { current }),
  };
});

const pick = vi.mocked(launchImageLibraryAsync);
const t = DICTIONARIES.uk;
const w = t.wishStep;
const hold = { holdId: 'h', holdToken: 'token' } as Hold;
const photo = (id: string) => ({ id, url: '/photo/' + id }) as VisitPhoto;
const list = (...ids: string[]) => ({ items: ids.map(photo), deleteAfter: null });
const asset = (uri: string) => ({
  uri,
  width: 100,
  height: 100,
  file: new File(['data'], uri, { type: 'image/png' }),
});
const flush = () => vi.advanceTimersByTimeAsync(0);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  pick.mockReset();
});

async function setup(...ids: string[]) {
  vi.useFakeTimers();
  refs.length = 0;
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'holdPhotos').mockResolvedValue(list(...ids));
  const post = vi.spyOn(ClientApi.prototype, 'addHoldPhoto').mockResolvedValue(photo('new'));
  // Keep the picker's state across presses and render its children with React Native Web.
  const state: unknown[] = [];
  function render() {
    let index = 0;
    refIndex = 0;
    vi.mocked(useState).mockImplementation((initial?: unknown) => {
      const i = index++;
      if (!(i in state)) state[i] = initial;
      return [
        state[i],
        (next: unknown) => {
          state[i] = typeof next === 'function' ? next(state[i]) : next;
        },
      ];
    });
    const view = WishPhotosPicker({ t, api, hold });
    vi.mocked(useState).mockRestore();
    const fields = view.props.children.at(-1).props.children;
    return {
      html: renderToStaticMarkup(view),
      row: fields[0].type(fields[0].props),
      add: fields.at(-1)?.props.onPress,
      retry: fields.at(-2)?.props.children.at(-1).props.failure?.retry,
    };
  }
  render();
  const cleanups = vi
    .mocked(useEffect)
    .mock.calls.slice(0, 2)
    .map(([effect]) => effect());
  await flush();
  return { render, post, read, unmount: () => cleanups.forEach((cleanup) => cleanup?.()) };
}

it('keeps the pending file when the retry list fails, then recognizes a lost success', async () => {
  const { render, post, read } = await setup();
  pick.mockResolvedValue({ canceled: false, assets: [asset('a')] });
  post.mockRejectedValueOnce(new TypeError('offline'));
  read
    .mockRejectedValueOnce(new ApiError(500, 'list failed'))
    .mockResolvedValueOnce({ items: [{ id: 'a' }] } as VisitPhotoList)
    .mockResolvedValueOnce(list('a'));
  render().add();
  await flush();
  for (let i = 0; i < 3; i++) {
    const failed = render();
    expect(failed.html).toContain(fill(w.photoAlt, { n: '1' }));
    expect(failed.add).toBeUndefined();
    failed.retry();
    failed.retry();
    await flush();
  }
  expect(read).toHaveBeenCalledTimes(4);
  expect(post).toHaveBeenCalledOnce();
  expect(render().html).toContain(w.photosRemove);
});

it('does not count a repeated upload ID as a third photo or lose the last file', async () => {
  const { render, post } = await setup('a', 'b');
  const last = asset('c');
  pick.mockResolvedValue({ canceled: false, assets: [last, asset('extra')] });
  post.mockResolvedValueOnce(photo('b'));
  render().add();
  await flush();
  expect(pick).toHaveBeenCalledWith(
    expect.objectContaining({ selectionLimit: 1, allowsMultipleSelection: false }),
  );
  const failed = render();
  expect(failed.html).toContain(t.retry);
  failed.retry();
  await flush();
  expect(post.mock.calls.map((call) => call[1])).toEqual([last.file, last.file]);
  const full = render();
  expect(full.add).toBeUndefined();
  expect(full.row.props.style.flexWrap).toBe('wrap');
  for (const n of ['1', '2', '3']) {
    const alt = fill(w.photoAlt, { n });
    expect(full.html).toContain(`aria-label="${alt}"`);
    expect(full.html).toContain(`aria-label="${w.photosRemove}: ${alt}"`);
  }
});

it('keeps existing photos through denied access and cancellation', async () => {
  const { render, post } = await setup('a');
  pick
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValueOnce({ canceled: true, assets: null });
  const initial = render();
  initial.add();
  initial.add();
  await flush();
  const denied = render();
  expect(denied.html).toContain(w.photosNoAccess);
  denied.add();
  await flush();
  expect(render().html).toEqual(initial.html);
  expect(pick).toHaveBeenCalledTimes(2);
  expect(post).not.toHaveBeenCalled();
});

it('stops the batch if a saved photo arrives after leaving', async () => {
  const { render, post, unmount } = await setup();
  pick.mockResolvedValue({ canceled: false, assets: [asset('a'), asset('b')] });
  const pending = Promise.withResolvers<VisitPhoto>();
  post.mockReturnValueOnce(pending.promise);
  render().add();
  await flush();
  unmount();
  pending.resolve(photo('a'));
  await flush();
  expect(post).toHaveBeenCalledOnce();
});
