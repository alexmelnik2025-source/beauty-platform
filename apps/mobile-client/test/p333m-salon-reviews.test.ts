import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type PublicReviews } from '../src/api';
import { pl } from '../src/locales/pl';
import { SalonReviews } from '../src/screens/SalonReviews';

type Control = {
  role?: string;
  busy?: boolean;
  accessibilityHint?: string;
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

const empty = { ...page, count: 0, average: null, stars: [], items: [], nextBefore: null };
const staff = { staffId: 'ewa', displayName: 'Ewa', count: 2, average: 4.5 };
const more = () => [...mounted].find((p) => p.label === pl.salonReviews.more);

it.each([
  { items: null },
  { count: -1 },
  { stars: [0, 0, 0, 1, -1] },
  { stars: [0, 0, 0, 1, '1'] },
  { staff: [{ ...staff, staffId: 42 }] },
  { staff: [{ ...staff, staffId: '  ' }] },
  { staff: [{ ...staff, count: -1 }] },
])('keeps the first page and retries malformed pagination metadata %j', async (invalid) => {
  const read = vi
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ ...older, ...invalid } as PublicReviews)
    .mockResolvedValueOnce(older);
  await render(JSON.stringify(invalid));
  await doublePress(pl.salonReviews.more);
  expect(texts()).toContain(pl.error.network);
  expect(texts()).toContain(review.text);
  expect(texts()).not.toContain(second.text);
  await doublePress(pl.retry);
  expect(read).toHaveBeenCalledTimes(3);
  expect(read.mock.calls[2]).toEqual(read.mock.calls[1]);
  expect(texts()).toContain(second.text);
  expect(more()).toBeUndefined();
});

it('ignores a late next page after leaving, including on a cached return', async () => {
  let finish!: (data: PublicReviews) => void;
  const late = new Promise<PublicReviews>((resolve) => {
    finish = resolve;
  });
  const read = vi
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(page)
    .mockReturnValueOnce(late)
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce(older);
  await render('original');
  await doublePress(pl.salonReviews.more);
  expect(read).toHaveBeenCalledTimes(2);
  expect(more()?.busy).toBe(true);
  await render('empty');
  await act(async () => finish({ ...older, items: [{ ...second, text: 'stale' }] }));
  expect([...mounted].find((p) => p.role === 'status')).toMatchObject({
    children: pl.salonReviews.empty,
    'aria-live': 'polite',
  });
  expect(texts()).not.toContain('stale');
  expect(more()).toBeUndefined();
  await render('original');
  await doublePress(pl.salonReviews.more);
  expect(read).toHaveBeenCalledTimes(4);
  expect(texts()).not.toContain('stale');
  expect(texts()).toContain(second.text);
});

it('keeps long filtered content and accessible counts at 320px with 200% text', async () => {
  const name = 'Ewa '.repeat(60).trim();
  const data = {
    ...page,
    staff: [
      { ...staff, displayName: name },
      { ...staff, staffId: 'other', displayName: 'Anna' },
    ],
    items: [{ ...review, staffName: name }],
  };
  vi.spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(data)
    .mockResolvedValueOnce({ ...data, nextBefore: null });
  await render('long');
  const filter = () =>
    [...mounted].find((p) => p.role === 'radio' && p.accessibilityLabel?.startsWith(name));
  expect(filter()?.accessibilityHint).toBe('4,5 z 5, ' + pl.salonReviews.title + ': 2');
  await act(async () => filter()!.onPress!());
  expect(filter()?.['aria-checked']).toBe(true);
  for (const value of [review.text, review.reply, filter()!.accessibilityLabel]) {
    const node = [...mounted].find((p) => p.children === value);
    expect(node).toBeDefined();
    expect(node?.numberOfLines).toBeUndefined();
  }
  expect(
    [...mounted].some(
      (p) => Array.isArray(p.style) && p.style.some((s) => s?.flexDirection === 'column'),
    ),
  ).toBe(true);
  expect([...mounted].find((p) => p.children === '★★★★★')?.accessibilityLabel).toBe('5 z 5');
  expect(
    [...mounted].some(
      (p) => p.accessibilityLabel === pl.salonReviews.salonReply + ': ' + review.reply,
    ),
  ).toBe(true);
});
