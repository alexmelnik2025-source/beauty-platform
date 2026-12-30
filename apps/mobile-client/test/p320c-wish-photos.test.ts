import { launchImageLibraryAsync, type ImagePickerResult } from 'expo-image-picker';
import { useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type Hold, type Locale, type VisitPhoto } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { WishPhotosPicker } from '../src/WishPhotosPicker';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: vi.fn() }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useState: vi.fn(react.useState),
    useEffect: vi.fn(),
    useRef: (current: unknown) => ({ current }),
  };
});

const pick = vi.mocked(launchImageLibraryAsync);
const hold = { holdId: 'hold', holdToken: 'token' } as Hold;
const saved = (id: string) => ({ id, url: '/photo/' + id }) as VisitPhoto;
const asset = (uri: string) => ({
  uri,
  width: 100,
  height: 100,
  file: new File(['data'], uri, { type: 'image/png' }),
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  pick.mockReset();
});

// Replay the picker's state between presses, rendering its children with React Native Web.
function setup(locale: Locale = 'en', photos: VisitPhoto[] = []) {
  vi.useFakeTimers();
  const t = DICTIONARIES[locale];
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const post = vi.spyOn(ClientApi.prototype, 'addHoldPhoto').mockResolvedValue(saved('new'));
  const state: unknown[] = [photos, false, null, true, 0, null];
  function render() {
    state.forEach((value, i) => {
      vi.mocked(useState).mockImplementationOnce(() => [
        value,
        (next: unknown) => {
          state[i] = typeof next === 'function' ? next(state[i]) : next;
        },
      ]);
    });
    const view = WishPhotosPicker({ t, api, hold });
    const fields = view.props.children.at(-1).props.children;
    return {
      html: renderToStaticMarkup(view),
      add: fields.at(-1)?.props.onPress,
      retry: fields.at(-2)?.props.children.at(-1).props.failure?.retry,
    };
  }
  return { render, t, api, post };
}

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'clears a previous access warning after opening and cancelling in %s',
  async (locale) => {
    const { render, t, post } = setup(locale);
    const w = t.wishStep;
    pick
      .mockRejectedValueOnce(new Error('Permission denied'))
      .mockResolvedValueOnce({ canceled: true, assets: null });
    const first = render();
    expect(first.html).toContain(`aria-label="${w.photosQ}"`);
    expect(first.html).toContain(w.photosLead);
    first.add();
    first.add();
    await vi.advanceTimersByTimeAsync(0);
    expect(pick).toHaveBeenCalledOnce();
    const denied = render();
    expect(denied.html).toContain(w.photosNoAccess);
    denied.add();
    await vi.advanceTimersByTimeAsync(0);
    expect(render().html).toBe(first.html);
    expect(post).not.toHaveBeenCalled();
  },
);

it('ignores an empty selection and rejects an unusable thumbnail before upload', async () => {
  const { render, t, post } = setup();
  pick
    .mockResolvedValueOnce({ canceled: false, assets: [] })
    .mockResolvedValueOnce({ canceled: false, assets: [asset(' ')] });
  const first = render();
  first.add();
  await vi.advanceTimersByTimeAsync(0);
  const empty = render();
  expect(empty.html).toBe(first.html);
  empty.add();
  await vi.advanceTimersByTimeAsync(0);
  expect(render().html).toContain(t.wishStep.photosBadType);
  expect(post).not.toHaveBeenCalled();
});

it('handles incomplete gallery data without reading or uploading a file', async () => {
  const { render, t, post } = setup();
  pick.mockResolvedValue({ canceled: false, assets: null } as unknown as ImagePickerResult);
  render().add();
  await vi.advanceTimersByTimeAsync(0);
  expect(render().html).toContain(t.wishStep.photosNoAccess);
  expect(post).not.toHaveBeenCalled();
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'caps an oversized selection and labels each thumbnail and removal in %s',
  async (locale) => {
    const { render, t, post } = setup(locale, [saved('a'), saved('b')]);
    const w = t.wishStep;
    pick.mockResolvedValue({ canceled: false, assets: [asset('c'), asset('d')] });
    render().add();
    await vi.advanceTimersByTimeAsync(0);
    expect(pick).toHaveBeenCalledWith(
      expect.objectContaining({ selectionLimit: 1, allowsMultipleSelection: false }),
    );
    expect(post).toHaveBeenCalledOnce();
    const full = render();
    expect(full.add).toBeUndefined();
    for (const n of ['1', '2', '3']) {
      const alt = fill(w.photoAlt, { n });
      expect(alt).toContain(n);
      expect(full.html).toContain(`aria-label="${w.photosRemove}: ${alt}"`);
      expect(full.html).toContain(`aria-label="${alt}"`);
    }
  },
);

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'in %s retries only the unfinished part of a batch after a network error and a double press',
  async (locale) => {
    const { render, api, t, post } = setup(locale);
    const a = asset('a'),
      b = asset('b');
    pick.mockResolvedValue({ canceled: false, assets: [a, b] });
    post.mockResolvedValueOnce(saved('a')).mockRejectedValueOnce(new TypeError('offline'));
    const read = vi
      .spyOn(api, 'holdPhotos')
      .mockResolvedValue({ items: [saved('a')], deleteAfter: null });
    render().add();
    await vi.advanceTimersByTimeAsync(0);
    const failed = render();
    expect(failed.html).toContain(t.error.network);
    expect(failed.html).toContain(t.retry);
    expect(failed.add).toBeUndefined();
    failed.retry();
    failed.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledTimes(3);
    expect(post.mock.calls[0]?.[1]).toBe(a.file);
    expect(post.mock.calls[1]?.[1]).toBe(b.file);
    expect(post.mock.calls[2]?.[1]).toBe(b.file);
    expect(render().html).not.toContain(t.error.network);
    expect(pick).toHaveBeenCalledOnce();
  },
);
