import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type PublicReviews } from '../src/api';
import { en } from '../src/locales/en';
import { uk } from '../src/locales/uk';
import { ru } from '../src/locales/ru';
import { pl } from '../src/locales/pl';
import { SalonReviews } from '../src/screens/SalonReviews';

const dictionaries = { pl, en, uk, ru };
type Language = keyof typeof dictionaries;
type Control = {
  role?: string;
  accessibilityLabel?: string;
  style?: unknown;
  numberOfLines?: number;
  label?: string;
  children?: ReactNode;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function ControlView(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: ControlView,
  Text: ControlView,
}));
vi.mock('../src/storage', () => ({ tokenStore: {} }));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: ControlView,
  Button: ControlView,
  ErrorText: ControlView,
  Pressable: ControlView,
}));

let root: Root;
beforeEach(() => {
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
const render = (slug: string, locale: Language = 'pl') =>
  act(async () => {
    root.render(createElement(SalonReviews, { api, t: dictionaries[locale], locale, slug }));
  });
const texts = () => [...mounted].map((p) => p.children);
async function doublePress(label: string) {
  const button = [...mounted].find((p) => p.label === label);
  expect(button?.onPress).toBeDefined();
  await act(async () => {
    button!.onPress!();
    button!.onPress!();
  });
}
const review = {
  id: 'first',
  text: 'Long review '.repeat(80),
  rating: 5,
  createdAt: '2026-12-01T10:00:00Z',
  staffId: 'ewa',
  staffName: 'Ewa',
  serviceName: 'Cut',
  reply: 'Thanks'.repeat(150),
  repliedAt: null,
};
const second = { ...review, id: 'second', text: 'Second review', rating: 4, reply: null };
const page: PublicReviews = {
  enabled: true,
  count: 2,
  average: 4.5,
  stars: [0, 0, 0, 1, 1],
  staff: [],
  items: [review],
  nextBefore: 'first',
};
const older = { ...page, items: [second], nextBefore: null };

const findText = (value: string) => [...mounted].find((p) => p.children === value);

it.each(Object.keys(dictionaries) as Language[])(
  'recovers from a network error to an empty list in %s',
  async (locale) => {
    const t = dictionaries[locale];
    const read = vi
      .spyOn(ClientApi.prototype, 'salonReviews')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce({
        ...page,
        items: [],
        average: null,
        count: 0,
        stars: [],
        nextBefore: null,
      });
    await render('empty-' + locale, locale);
    expect(texts()).toContain(t.error.network);
    expect(texts()).not.toContain(t.salonReviews.empty);
    await doublePress(t.retry);
    expect(read).toHaveBeenCalledTimes(2);
    expect(findText(t.salonReviews.empty)?.role).toBe('status');
    expect(texts()).not.toContain(t.error.network);
    expect([...mounted].some((p) => p.label === t.salonReviews.more)).toBe(false);
  },
);

it.each([
  ['pl', '4,5', 'opinie', 'z'],
  ['en', '4.5', 'reviews', 'out of'],
  ['uk', '4,5', 'відгуків', 'з'],
  ['ru', '4,5', 'отзывов', 'из'],
] as const)(
  'shows full reviews, replies and accessible ratings at 320px and 200%% in %s',
  async (locale, average, noun, outOf) => {
    const t = dictionaries[locale];
    const r = t.salonReviews;
    const read = vi
      .spyOn(ClientApi.prototype, 'salonReviews')
      .mockResolvedValueOnce(page)
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(older);
    const slug = 'long-' + locale;
    await render(slug, locale);
    for (const value of [...Object.values(r), t.retry, t.error.network])
      expect(value.trim()).not.toBe('');
    expect(findText('★ ' + average + ' · ' + noun + ': 2')?.accessibilityLabel).toBe(
      average + ' ' + outOf + ' 5, ' + r.title + ': 2',
    );
    expect(findText('★★★★★')?.accessibilityLabel).toBe('5 ' + outOf + ' 5');
    expect([...mounted]).toContainEqual(
      expect.objectContaining({ accessibilityLabel: r.salonReply + ': ' + review.reply }),
    );
    for (const value of [review.text, review.reply, r.salonReply]) {
      expect(findText(value)).toBeDefined();
      expect(findText(value)?.numberOfLines).toBeUndefined();
    }
    expect(
      [...mounted].some(
        (p) => Array.isArray(p.style) && p.style.some((s) => s?.flexDirection === 'column'),
      ),
    ).toBe(true);
    await doublePress(r.more);
    expect(read).toHaveBeenCalledTimes(2);
    expect(texts()).toContain(t.error.network);
    expect(texts()).toContain(review.text);
    await doublePress(t.retry);
    expect(read.mock.calls.slice(1)).toEqual([
      [slug, { before: 'first' }],
      [slug, { before: 'first' }],
    ]);
    expect(texts()).toContain(second.text);
    expect(texts().filter((s) => s === review.reply)).toHaveLength(1);
    expect([...mounted].some((p) => p.label === r.more)).toBe(false);
  },
);

it.each([
  { staffName: 42 },
  { serviceName: {} },
  { id: 7 },
  { reply: {} },
  { text: {} },
  { rating: 6 },
])('rejects malformed rows (%j) before appending and allows retry', async (invalid) => {
  vi.spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ ...older, items: [{ ...second, ...invalid }] } as PublicReviews)
    .mockResolvedValueOnce(older);
  await render(JSON.stringify(invalid));
  await doublePress(pl.salonReviews.more);
  expect(texts()).toContain(pl.error.network);
  expect(texts()).toContain(review.text);
  await doublePress(pl.retry);
  expect(texts()).toContain(second.text);
});

it.each(Object.keys(dictionaries) as Language[])(
  'keeps the localized count label for 1, 5 and 21 reviews in %s',
  async (locale) => {
    const t = dictionaries[locale];
    const read = vi.spyOn(ClientApi.prototype, 'salonReviews');
    for (const count of [1, 5, 21]) {
      read.mockResolvedValueOnce({
        ...page,
        average: 5,
        count,
        stars: [0, 0, 0, 0, count],
        nextBefore: null,
        items: [{ ...review, text: null, reply: null, staffName: '', serviceName: '' }],
      });
      await render(locale + '-' + count, locale);
      const summary = [...mounted].find(
        (p) => p.role === 'img' && typeof p.children === 'string' && p.children.startsWith('★ '),
      );
      expect(summary?.children).toMatch(new RegExp(': ' + count + '$'));
      expect(summary?.accessibilityLabel).toContain(t.salonReviews.title + ': ' + count);
      expect(texts()).not.toContain(t.salonReviews.salonReply);
    }
  },
);
