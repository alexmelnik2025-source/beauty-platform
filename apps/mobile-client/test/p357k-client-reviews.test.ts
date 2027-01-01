import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type PublicReviews, type VisitReview } from '../src/api';
import { ReviewCard } from '../src/ReviewCard';
import { pl } from '../src/locales/pl';
import { SalonReviews } from '../src/screens/SalonReviews';

type Control = {
  onChangeText?: (value: string) => void;
  'aria-checked'?: boolean;
  accessibilityLabel?: string;
  label?: string;
  children?: ReactNode;
  onPress?: () => void;
};
const mounted = new Set<Control>();
function useMountedControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}

function ControlView(props: Control) {
  useMountedControl(props);
  return props.children;
}

function ControlText(props: Control) {
  useMountedControl(props);
  return null;
}
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: ControlView,
  Text: ControlText,
  Pressable: ControlView,
}));
vi.mock('../src/storage', () => ({ tokenStore: {} }));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: ControlView,
  FieldInput: ControlView,
  Button: ControlView,
  ErrorText: ControlText,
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
async function tap(label: string) {
  const press = button(label)?.onPress;
  if (!press) throw new Error('Missing action: ' + label);
  await act(async () => {
    press();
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
const anna = { staffId: 'anna', displayName: 'Anna', count: 1, average: 5 };
const ola = { staffId: 'ola', displayName: 'Ola', count: 0, average: null };
const single: PublicReviews = {
  ...empty,
  count: 1,
  average: 5,
  stars: [0, 0, 0, 0, 1],
  staff: [anna, ola],
  items: [review],
};
const { everyone, more, empty: noReviews } = pl.salonReviews;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('keeps the salon average when one specialist has no reviews and restores the only row for everyone', async () => {
  const read = vi
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(single)
    .mockResolvedValueOnce({ ...empty, staff: single.staff })
    .mockResolvedValueOnce(single);
  await render('one');
  expect(texts()).toContain(review.text);
  await tap('Ola (0)');
  expect(texts()).toContain(noReviews);
  expect(texts()).not.toContain(review.text);
  expect(texts()).toContain('★ 5,0 · opinie: 1');
  expect(button('Ola (0)')?.['aria-checked']).toBe(true);
  await tap(everyone);
  expect(read.mock.calls).toEqual([
    ['one', {}],
    ['one', { staffId: 'ola' }],
    ['one', {}],
  ]);
  expect(texts()).not.toContain(noReviews);
  expect(texts().filter((text) => text === review.text)).toHaveLength(1);
  expect(button(more)).toBeUndefined();
});

it('refreshes only the salon summary when it arrives after the next specialist page', async () => {
  const summary = deferred<PublicReviews>();
  const staff = [
    { ...anna, count: 2, average: 4.5 },
    { ...ola, count: 1, average: 3 },
  ];
  const filtered = {
    ...single,
    staff,
    count: 2,
    average: 4.5,
    stars: [0, 0, 0, 1, 1],
    nextBefore: 'older',
  };
  const older = {
    ...review,
    id: 'old',
    rating: 4,
    text: 'Starsza opinia',
    createdAt: '2026-11-01T10:00:00Z',
  };
  const read = vi
    .spyOn(ClientApi.prototype, 'salonReviews')
    .mockResolvedValueOnce(single)
    .mockResolvedValueOnce(filtered)
    .mockReturnValueOnce(summary.promise)
    .mockResolvedValueOnce({ ...filtered, items: [older], nextBefore: 'older' });
  await render('refresh');
  await tap('Anna ★ 5,0 (1)');
  expect(texts()).not.toContain('★ 5,0 · opinie: 1');
  await tap(more);
  expect(read).toHaveBeenNthCalledWith(3, 'refresh');
  expect(read).toHaveBeenNthCalledWith(4, 'refresh', { staffId: 'anna', before: 'older' });
  expect(texts()).toContain(older.text);
  await act(async () =>
    summary.resolve({
      ...single,
      staff,
      count: 3,
      average: 4,
      stars: [0, 0, 1, 1, 1],
      items: [
        {
          ...review,
          id: 'other',
          staffId: 'ola',
          staffName: 'Ola',
          rating: 3,
          text: 'Inna opinia',
        },
      ],
      nextBefore: 'salon',
    }),
  );
  expect(texts()).toContain('★ 4,0 · opinie: 3');
  expect(texts()).not.toContain('Inna opinia');
  expect(texts().filter((text) => text === review.text || text === older.text)).toEqual([
    review.text,
    older.text,
  ]);
  expect(button('Anna ★ 4,5 (2)')?.['aria-checked']).toBe(true);
  expect(button('★ 3 (1)')).toBeUndefined();
  expect(button(more)).toBeUndefined();
});

it('reads back the saved long review on return when the pending edit gets an incomplete acknowledgement', async () => {
  const pending = deferred<VisitReview>();
  const previous = {
    rating: 4,
    text: 'Ok',
    createdAt: '',
    updatedAt: '',
    reply: null,
    repliedAt: null,
  };
  const visit = { canReview: true, reviewUntil: null, review: previous };
  const text = 'Dobra wizyta! '.repeat(71) + 'Super!';
  const read = vi
    .spyOn(api, 'visitReview')
    .mockResolvedValueOnce(visit)
    .mockResolvedValueOnce({ ...visit, review: { ...previous, text, reply: 'Dziękujemy!' } });
  const write = vi.spyOn(api, 'writeReview').mockReturnValueOnce(pending.promise);
  const open = () =>
    act(async () =>
      root.render(
        createElement(ReviewCard, { api, t: pl, locale: 'pl', visitId: 'v', staffName: 'Anna' }),
      ),
    );
  await open();
  await tap(pl.review.change);
  const input = [...mounted].find((p) => p.onChangeText);
  await act(async () => input!.onChangeText!(text));
  await tap(pl.review.send);
  expect(write).toHaveBeenCalledWith('v', 4, text, undefined);
  await act(async () => root.render(null));
  await open();
  expect(read).toHaveBeenCalledTimes(1);
  expect(button(pl.review.send)).toBeUndefined();
  await act(async () => pending.resolve({ ...visit, review: null }));
  expect(read.mock.calls).toEqual([['v'], ['v']]);
  expect(write).toHaveBeenCalledTimes(1);
  expect(texts()).toContain(text);
  expect(texts()).toContain('Dziękujemy!');
  expect(texts()).not.toContain(previous.text);
  expect(button(pl.review.change)).toBeDefined();
});
