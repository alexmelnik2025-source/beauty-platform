import { launchImageLibraryAsync, type ImagePickerResult } from 'expo-image-picker';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Image, Text, View } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type Hold, type VisitPhoto } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ErrorText, Pressable } from '../src/ui';
import { NO_WISHES, type VisitWishes } from '../src/wishes';
import { WishPhotosPicker, VisitPhotos } from '../src/WishPhotosPicker';
import { WishesPicker } from '../src/WishesPicker';

vi.mock('expo-secure-store', () => ({}));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: vi.fn() }));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Image: vi.fn(() => null),
  Text: vi.fn(() => null),
  View: vi.fn(({ children }: { children: ReactNode }) => children),
}));

// Track only mounted actions so a removed retry or add button cannot be pressed.
type Action = { label: string; a11yLabel?: string; disabled?: boolean; onPress: () => void };
const buttons = new Map<string, Action>();
vi.mock('../src/ui', () => ({
  colors: {},
  Button(props: Action) {
    useLayoutEffect(() => {
      const label = props.a11yLabel ?? props.label;
      buttons.set(label, props);
      return () => {
        buttons.delete(label);
      };
    }, [props]);
    return null;
  },
  ErrorText: vi.fn(() => null),
  Pressable: vi.fn(({ children }: { children: ReactNode }) => children),
  FieldInput: () => null,
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.mocked(launchImageLibraryAsync).mockReset();
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.pl;
const w = t.wishStep;
const hold = { holdId: 'hold', holdToken: 'test' } as Hold;
const photo = (id: string) => ({ id, url: '/photos/' + id }) as VisitPhoto;
const list = (...ids: string[]) => ({ items: ids.map(photo), deleteAfter: null });
const asset = (uri: string) => ({
  uri,
  width: 100,
  height: 100,
  file: new File([uri], uri, { type: 'image/png' }),
});
const alt = (n: number) => fill(w.photoAlt, { n: String(n) });
const remove = (n: number) => `${w.photosRemove}: ${alt(n)}`;
const pick = vi.mocked(launchImageLibraryAsync);
const render = (node: ReactNode) => act(async () => root.render(node));
function client() {
  return new ClientApi('', { get: vi.fn(), set: vi.fn() });
}
async function press(label: string, twice = false) {
  const button = buttons.get(label)!;
  expect(button.disabled).toBeFalsy();
  await act(async () => {
    button.onPress();
    if (twice) button.onPress();
  });
}

it('hides an empty visit gallery and ignores a late list for the previous visit', async () => {
  const api = client();
  const late = Promise.withResolvers<ReturnType<typeof list>>();
  vi.spyOn(api, 'visitPhotos').mockReturnValueOnce(late.promise).mockResolvedValue(list());
  const open = (id: string) =>
    render(
      h(VisitPhotos, {
        api,
        t,
        locale: 'pl',
        visit: { id, timezone: 'Europe/Warsaw', canChangeWishes: true },
      }),
    );
  await open('old');
  await open('new');
  expect(vi.mocked(api.visitPhotos).mock.calls).toEqual([['old'], ['new']]);
  await act(async () => late.resolve(list('private')));
  expect(View).not.toHaveBeenCalled();
  expect(Image).not.toHaveBeenCalled();
  expect(buttons.size).toBe(0);
});

it('recovers from gallery denial and ignores a selection returned after leaving', async () => {
  const api = client();
  vi.spyOn(api, 'holdPhotos').mockResolvedValue(list());
  const post = vi.spyOn(ClientApi.prototype, 'addHoldPhoto').mockResolvedValue(photo('a'));
  const late = Promise.withResolvers<ImagePickerResult>();
  pick.mockRejectedValueOnce(new Error('denied')).mockReturnValueOnce(late.promise);
  await render(h(WishPhotosPicker, { api, t, hold }));
  expect(Image).not.toHaveBeenCalled();
  await press(w.photosAdd, true);
  expect(pick).toHaveBeenCalledOnce();
  expect(vi.mocked(ErrorText).mock.lastCall![0].children).toContain(w.photosNoAccess);
  await press(w.photosAdd);
  expect(pick).toHaveBeenCalledTimes(2);
  expect(buttons.get(w.photosUploading)?.disabled).toBe(true);
  await render(null);
  await act(async () => late.resolve({ canceled: false, assets: [asset('a')] }));
  expect(post).not.toHaveBeenCalled();
});

it('retries only the unfinished part of a batch, then frees one place on double removal', async () => {
  const api = client();
  const read = vi
    .spyOn(api, 'holdPhotos')
    .mockResolvedValueOnce(list())
    .mockResolvedValue(list('a'));
  const del = vi.spyOn(api, 'removeHoldPhoto').mockResolvedValue(undefined);
  const post = vi
    .spyOn(ClientApi.prototype, 'addHoldPhoto')
    .mockResolvedValueOnce(photo('a'))
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(photo('b'))
    .mockResolvedValueOnce(photo('c'));
  pick
    .mockResolvedValueOnce({ canceled: false, assets: ['a', 'b', 'c', 'extra'].map(asset) })
    .mockResolvedValueOnce({ canceled: true, assets: null });
  await render(h(WishPhotosPicker, { api, t, hold }));
  await press(w.photosAdd, true);
  expect(pick).toHaveBeenCalledOnce();
  expect(post).toHaveBeenCalledTimes(2);
  expect(buttons.has(w.photosAdd)).toBe(false);
  expect(vi.mocked(Image).mock.lastCall![0]).toMatchObject({
    source: { uri: 'b' },
    accessible: true,
    accessibilityLabel: alt(2),
  });
  await press(t.retry, true);
  expect(read).toHaveBeenCalledTimes(2);
  expect(post.mock.calls.map(([, file]) => (file as File).name)).toEqual(['a', 'b', 'b', 'c']);
  expect([...buttons.keys()]).toEqual([remove(1), remove(2), remove(3)]);
  await press(remove(2), true);
  expect(del.mock.calls).toEqual([[hold, 'b']]);
  await press(w.photosAdd);
  expect(pick).toHaveBeenLastCalledWith(
    expect.objectContaining({
      selectionLimit: 1,
      allowsMultipleSelection: false,
    }),
  );
});

it('keeps only the opt-out for an incomplete menu and clears it on a second tap', async () => {
  const onChange = vi.fn<(value: VisitWishes) => void>();
  const onChoice = vi.fn();
  const value = {
    ...NO_WISHES,
    mood: 'quiet' as const,
    note: 'Hello',
    drinkId: 'old',
    drinkName: 'Latte',
  };
  const questions = { mood: false, note: false, drinks: [] };
  const props = { t, value, questions, booking: true, onChange, onChoice };
  await render(h(WishesPicker, props));
  expect(View).not.toHaveBeenCalled();
  await render(
    h(WishesPicker, {
      ...props,
      questions: {
        ...questions,
        drinks: ['tea'],
        drinkMenu: [{ id: 'old', name: ' ', photoUrl: null }],
      },
    }),
  );
  expect(Pressable).toHaveBeenCalledOnce();
  const choice = vi.mocked(Pressable).mock.lastCall![0];
  expect(choice.accessibilityLabel).toBe(w.drink.none);
  await act(async () => {
    choice.onPress!({} as never);
    choice.onPress!({} as never);
  });
  expect(onChange.mock.calls).toEqual(
    ['none', null].map((drink) => [
      {
        mood: 'quiet',
        note: 'Hello',
        drinkId: null,
        drink,
      },
    ]),
  );
  expect(onChoice.mock.calls).toEqual(onChange.mock.calls);
});

it('allows long menu labels to wrap at 320 px and 200% without losing selection or the field error', async () => {
  const name = 'Cappuccino '.repeat(8).trim();
  await render(
    h(WishesPicker, {
      t,
      booking: true,
      disabled: true,
      invalid: 'drinkId',
      onChange: vi.fn(),
      questions: {
        mood: false,
        note: false,
        drinks: [],
        drinkMenu: [{ id: 'c', name, photoUrl: '/cup' }],
      },
      value: { ...NO_WISHES, drinkId: 'c' },
    }),
  );
  const choice = vi.mocked(Pressable).mock.calls.find(([p]) => p.accessibilityLabel === name)![0];
  expect(choice.accessibilityState).toMatchObject({ selected: true, disabled: true });
  expect(choice.style).toContainEqual(expect.objectContaining({ maxWidth: '100%' }));
  expect(
    vi
      .mocked(View)
      .mock.calls.some(([p]) => p.style && 'flexWrap' in p.style && p.style.flexWrap === 'wrap'),
  ).toBe(true);
  const label = vi.mocked(Text).mock.calls.find(([p]) => p.children === name)![0];
  expect(label.numberOfLines).toBeUndefined();
  expect(label.style).toContainEqual(expect.objectContaining({ flexShrink: 1 }));
  expect(vi.mocked(Image).mock.lastCall![0].accessible).toBe(false);
  expect(vi.mocked(ErrorText).mock.lastCall![0].children).toContain(w.badChoice);
});
