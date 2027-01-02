import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type PublicReviews } from '../src/api';
import { pl } from '../src/locales/pl';
import { SalonReviews } from '../src/screens/SalonReviews';

type Control = {
  role?: string;
  busy?: boolean;
  'aria-live'?: string;
  'aria-checked'?: boolean;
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
const render = (slug: string) =>
  act(async () => {
    root.render(createElement(SalonReviews, { api, t: pl, locale: 'pl', slug }));
  });
const texts = () => [...mounted].map((p) => p.children);
const button = (label: string) =>
  [...mounted].find((p) => p.label === label || p.accessibilityLabel === label);
async function tap(label: string, twice = false) {
  const press = button(label)?.onPress;
  if (!press) throw new Error('Missing action: ' + label);
  await act(async () => {
    press();
    if (twice) press();
  });
}

const empty: PublicReviews = {
  enabled: true,
  count: 0,
  average: null,
  stars: [],
  staff: [],
  items: [],
  nextBefore: null,
};
const review = {
  id: 'new',
  text: 'Świetna obsługa',
  rating: 5,
  createdAt: '2026-12-01T10:00:00Z',
  staffId: 'anna',
  staffName: 'Anna',
  serviceName: 'Cięcie',
  reply: null,
  repliedAt: null,
};
const first = { ...empty, count: 1, average: 5, stars: [0, 0, 0, 0, 1], items: [review] };
const page = { ...first, count: 3, average: 4.7, stars: [0, 0, 0, 1, 2], nextBefore: 'next' };
const { more, title } = pl.salonReviews;

it('checks again for the first review when reopening an empty salon', async () => {
  const read = vi
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce({ ...empty, enabled: false })
    .mockResolvedValueOnce(first);
  await render('new');
  expect([...mounted].find((p) => p.role === 'status')).toMatchObject({
    children: pl.salonReviews.empty,
    'aria-live': 'polite',
  });
  expect([...mounted].some((p) => ['heading', 'img', 'radiogroup'].includes(p.role ?? ''))).toBe(
    false,
  );
  expect(button(more)).toBeUndefined();
  await render('disabled');
  expect([...mounted].find((p) => p.role === 'status')).toMatchObject({
    children: pl.salonReviews.disabled,
    'aria-live': 'polite',
  });
  expect(texts()).not.toContain(pl.salonReviews.empty);
  await render('new');
  expect(read).toHaveBeenNthCalledWith(3, 'new', {});
  expect(texts()).toContain(review.text);
  expect(texts()).not.toContain(pl.salonReviews.empty);
  expect([...mounted].find((p) => p.role === 'heading')?.children).toBe(title);
});

it('retains the selected rating and retry after reselecting it, then appends a long review at 320px and 200% text', async () => {
  const text = 'Bardzo dobra wizyta '.repeat(49) + '\nDziękuję!';
  const older = {
    ...review,
    id: 'older',
    text,
    createdAt: '2026-11-30T10:00:00Z',
    staffName: 'Anna Nowak',
    serviceName: 'Strzyżenie',
  };
  const read = vi
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ ...page, nextBefore: 'five' })
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce({ ...page, items: [older], nextBefore: null });
  const rating = '★ 5 (2)';
  await render('filtered');
  await tap(rating);
  await tap(more, true);
  await tap(rating);
  expect(texts()).toContain(pl.error.network);
  expect(texts()).toContain(review.text);
  expect(button(more)).toBeUndefined();
  expect(button(rating)?.['aria-checked']).toBe(true);
  await tap(pl.retry, true);
  expect(read.mock.calls.slice(2)).toEqual([
    ['filtered', { rating: 5, before: 'five' }],
    ['filtered', { rating: 5, before: 'five' }],
  ]);
  expect(texts()).not.toContain(pl.error.network);
  expect(button(pl.retry)).toBeUndefined();
  expect(button(more)).toBeUndefined();
  expect(texts().filter((s) => s === review.text || s === text)).toEqual([review.text, text]);
  expect([...mounted].find((p) => p.children === text)?.numberOfLines).toBeUndefined();
  const byline = [...mounted].find(
    (p) => typeof p.children === 'string' && p.children.includes(older.staffName),
  );
  expect(byline?.style).toContainEqual({ maxWidth: '100%' });
  expect(
    [...mounted].filter((p) => p.role === 'img' && p.accessibilityLabel === '5 z 5'),
  ).toHaveLength(2);
});

it('discards a late failed retry after leaving and lets the next visit load more', async () => {
  let fail!: (error: Error) => void;
  const pending = new Promise<PublicReviews>((_, reject) => {
    fail = reject;
  });
  const read = vi
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({
      ...page,
      items: [{ ...review, id: 'broken', text: 42 }],
    } as unknown as PublicReviews)
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce({
      ...page,
      items: [{ ...review, id: 'older', text: 'Super' }],
      nextBefore: null,
    });
  await render('original');
  await tap(more);
  expect(texts()).toContain(pl.error.network);
  await tap(pl.retry, true);
  expect(button(more)?.busy).toBe(true);
  await render('other');
  await act(async () => fail(new TypeError('offline')));
  expect(texts()).toContain(pl.salonReviews.empty);
  expect(button(pl.retry)).toBeUndefined();
  await render('original');
  expect(button(more)?.busy).toBe(false);
  await tap(more);
  expect(read).toHaveBeenNthCalledWith(5, 'original', { before: 'next' });
  expect(texts()).toContain('Super');
  expect(texts()).toContain(review.text);
});
