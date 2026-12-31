import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type PublicReviews } from '../src/api';
import { fill } from '../src/i18n';
import { pl } from '../src/locales/pl';
import { SalonReviews } from '../src/screens/SalonReviews';

type Control = {
  role?: string;
  'aria-live'?: string;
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
const more = () => [...mounted].find((p) => p.label === pl.salonReviews.more);

it.each([null, undefined, '', ' \n\t '])(
  'keeps the accessible rating without blank text or reply blocks (%j) at 320px and 200%',
  async (blank) => {
    const service = 'Strzyżenie '.repeat(30).trim();
    const item = { ...review, serviceName: service, text: blank, reply: blank };
    vi.spyOn(ClientApi.prototype, 'salonReviews').mockResolvedValueOnce({
      ...page,
      items: [item],
      nextBefore: null,
    } as PublicReviews);
    await render('blank-' + String(blank));
    expect([...mounted].find((p) => p.children === '★★★★★')).toMatchObject({
      role: 'img',
      accessibilityLabel: fill(pl.review.outOf, { n: '5' }),
    });
    expect(texts()).not.toContain(pl.salonReviews.salonReply);
    expect(texts().some((s) => typeof s === 'string' && !s.trim())).toBe(false);
    const line = [...mounted].find(
      (p) => typeof p.children === 'string' && p.children.includes(service),
    );
    expect(line?.style).toContainEqual({ maxWidth: '100%' });
    expect(line?.numberOfLines).toBeUndefined();
  },
);

it.each([null, undefined])(
  'retries the same page when a rating is missing (%j)',
  async (rating) => {
    const slug = 'missing-' + String(rating);
    const read = vi
      .spyOn(ClientApi.prototype, 'salonReviews')
      .mockResolvedValueOnce({ ...page, items: [{ ...review, text: null }] })
      .mockResolvedValueOnce({
        ...older,
        items: [{ ...second, rating }],
      } as unknown as PublicReviews)
      .mockResolvedValueOnce(older);
    await render(slug);
    await doublePress(pl.salonReviews.more);
    expect(texts()).toContain(pl.error.network);
    expect(texts()).not.toContain(second.text);
    expect(
      [...mounted].some(
        (p) => p.accessibilityLabel === `${pl.salonReviews.salonReply}: ${review.reply}`,
      ),
    ).toBe(true);
    await doublePress(pl.retry);
    expect(read.mock.calls.slice(1)).toEqual([
      [slug, { before: 'first' }],
      [slug, { before: 'first' }],
    ]);
    expect(texts().filter((s) => s === second.text)).toHaveLength(1);
    expect(texts()).toContain('★★★★★');
    expect(more()).toBeUndefined();
  },
);

it('keeps the empty state when an earlier salon request finishes after navigation', async () => {
  let finish!: (data: PublicReviews) => void;
  const pending = new Promise<PublicReviews>((resolve) => {
    finish = resolve;
  });
  const read = vi
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce(older);
  await render('late');
  await render('empty');
  await act(async () => finish(page));
  expect([...mounted].find((p) => p.role === 'status')).toMatchObject({
    children: pl.salonReviews.empty,
    'aria-live': 'polite',
  });
  expect(texts()).not.toContain(review.text);
  expect(more()).toBeUndefined();
  await render('late');
  expect(read).toHaveBeenCalledTimes(3);
  expect(texts()).toContain(second.text);
});
