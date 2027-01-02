import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type PublicReviews } from '../src/api';
import { pl } from '../src/locales/pl';
import { SalonReviews } from '../src/screens/SalonReviews';

type Control = { label?: string; children?: ReactNode; onPress?: () => void };
const mounted = new Set<Control>();
function ControlView(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
function group({ children }: Control) {
  return children;
}
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: group,
  Text: ControlView,
}));
vi.mock('../src/storage', () => ({ tokenStore: {} }));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: group,
  Button: ControlView,
  ErrorText: ControlView,
  Pressable: group,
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
async function press(label: string) {
  const button = [...mounted].find((p) => p.label === label);
  expect(button?.onPress).toBeDefined();
  await act(async () => button!.onPress!());
}
const review = {
  id: 'first',
  text: 'First review',
  rating: 5,
  createdAt: '2026-12-01T10:00:00Z',
  staffId: 'ewa',
  staffName: 'Ewa',
  serviceName: 'Cut',
  reply: null,
  repliedAt: null,
};
const second = { ...review, id: 'second', text: 'Second review', rating: 4 };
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

it.each(['stars', 'staff', 'enabled', 'items', 'count', 'average', 'nextBefore'])(
  'can retry a first page missing %s',
  async (field) => {
    const partial = { ...page };
    Reflect.deleteProperty(partial, field);
    vi.spyOn(ClientApi.prototype, 'salonReviews')
      .mockResolvedValueOnce(partial)
      .mockResolvedValueOnce(page);
    await render(field);
    expect(texts()).not.toContain(review.text);
    expect(texts()).not.toContain('★ 4,5 · opinie: 2');
    await press(pl.retry);
    expect(texts()).toContain(review.text);
  },
);

it('keeps visible reviews and retries the same cursor after an incomplete page', async () => {
  const read = vi
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ ...older, items: [null] } as unknown as PublicReviews)
    .mockResolvedValueOnce(older);
  await render('more');
  await press(pl.salonReviews.more);
  expect(texts()).toContain(review.text);
  await press(pl.retry);
  expect(read).toHaveBeenLastCalledWith('more', { before: 'first' });
  expect(texts()).toEqual(expect.arrayContaining([review.text, second.text]));
});

it('explains disabled reviews even when the response omits the unused lists', async () => {
  vi.spyOn(ClientApi.prototype, 'salonReviews').mockResolvedValueOnce({
    enabled: false,
  } as PublicReviews);
  await render('disabled');
  expect(texts()).toEqual(['Salon wyłączył opinie']);
});
