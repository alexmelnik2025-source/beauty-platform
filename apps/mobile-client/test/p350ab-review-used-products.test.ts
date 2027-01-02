import { checkoutCopy } from '@beauty/api-client/checkout';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, ClientApi, type UsedProducts, type VisitReview } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ReviewCard } from '../src/ReviewCard';
import { UsedProductsCard } from '../src/screens/UsedProductsCard';
import { Button, ErrorText, FieldInput } from '../src/ui';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: vi.fn(({ children }: { children: ReactNode }) => children),
  Text: vi.fn(() => null),
  Image: vi.fn(() => null),
  Pressable: vi.fn(() => null),
}));
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));
vi.mock('../src/ui', () => ({
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  FieldInput: vi.fn(() => null),
  colors: {},
}));

let root: ReturnType<typeof createRoot>;
let api: ClientApi;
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
  api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.uk;
const r = t.review;
const s = t.visitProducts;
const texts = () => vi.mocked(Text).mock.calls.map(([props]) => props);
const views = () => vi.mocked(View).mock.calls.map(([props]) => props);
const buttons = () => vi.mocked(Button).mock.calls.map(([props]) => props);
const empty: VisitReview = { canReview: false, reviewUntil: null, review: null };
const date = '2026-12-01T10:00:00Z';
const ratingOnly = {
  rating: 4,
  text: null,
  reply: null,
  repliedAt: null,
  createdAt: date,
  updatedAt: date,
};
const ratingLabel = fill(r.outOf, { n: '4' });

async function showReview(visitId: string, onSessionEnded = vi.fn()) {
  await act(async () =>
    root.render(
      createElement(ReviewCard, {
        api,
        t,
        locale: 'uk',
        visitId,
        staffName: '',
        onSessionEnded,
      }),
    ),
  );
}

it('keeps an ineligible visit empty even when an earlier review read expires', async () => {
  let expire!: (error: ApiError) => void;
  const previous = new Promise<VisitReview>((_, reject) => {
    expire = reject;
  });
  const read = vi.spyOn(api, 'visitReview').mockReturnValueOnce(previous).mockResolvedValue(empty);
  const ended = vi.fn();
  await showReview('previous', ended);
  await showReview('current', ended);
  await act(async () => expire(new ApiError(401, 'Unauthorized')));
  expect(read.mock.calls).toEqual([['previous'], ['current']]);
  expect(ended).not.toHaveBeenCalled();
  expect(View).not.toHaveBeenCalled();
  expect(Button).not.toHaveBeenCalled();
  expect(FieldInput).not.toHaveBeenCalled();
});

it('announces a final rating without an empty comment, reply or edit action', async () => {
  vi.spyOn(api, 'visitReview').mockResolvedValue({ ...empty, review: ratingOnly });
  await showReview('closed');
  expect(texts()).toEqual([
    expect.objectContaining({ role: 'heading', children: r.title }),
    expect.objectContaining({ role: 'img', 'aria-label': ratingLabel }),
  ]);
  expect(views().some((view) => view.accessible)).toBe(false);
  expect(Button).not.toHaveBeenCalled();
});

it('reads the full salon reply and preserves a 1000-character review through editing and double submit', async () => {
  const text = 'а'.repeat(993) + '\nКінець';
  const reply = 'Дякуємо!\nДо зустрічі.';
  const saved = {
    ...empty,
    canReview: true,
    review: { ...ratingOnly, text, reply, repliedAt: date },
  };
  vi.spyOn(api, 'visitReview').mockResolvedValue(saved);
  const write = vi.spyOn(api, 'writeReview').mockResolvedValue(saved);
  await showReview('editable');
  const comment = texts().find((p) => p.children === text);
  expect(comment).toBeDefined();
  expect(comment?.numberOfLines).toBeUndefined();
  expect(views()).toContainEqual(
    expect.objectContaining({ accessible: true, accessibilityLabel: r.salonReply + ': ' + reply }),
  );
  await act(async () =>
    buttons()
      .find((p) => p.label === r.change)!
      .onPress(),
  );
  expect(vi.mocked(FieldInput).mock.lastCall![0]).toMatchObject({
    accessibilityLabel: r.text,
    multiline: true,
    value: text,
  });
  expect(vi.mocked(Pressable).mock.calls.map(([p]) => p)).toContainEqual(
    expect.objectContaining({
      role: 'radio',
      accessibilityLabel: ratingLabel,
      accessibilityState: expect.objectContaining({ checked: true }),
    }),
  );
  const send = buttons().find((p) => p.label === r.send)!;
  await act(async () => {
    send.onPress();
    send.onPress();
  });
  expect(write.mock.calls).toEqual([['editable', 4, text, undefined]]);
  expect(texts()).toContainEqual(expect.objectContaining({ role: 'status', children: r.thanks }));
});

const list: UsedProducts = {
  currency: 'PLN',
  nextVisit: null,
  rebook: { serviceId: 'cut', staffId: 'anna' },
  products: [],
};
const wax = {
  id: 'wax',
  name: 'Віск',
  photoId: 'photo',
  brand: null,
  available: true,
  priceGrosze: 1000,
  reservedForNext: false,
};
async function showProducts(visitId: string) {
  await act(async () =>
    root.render(
      createElement(UsedProductsCard, {
        api,
        t,
        locale: 'uk',
        visitId,
        onBookNext: vi.fn(),
      }),
    ),
  );
}

it('keeps the zero count at large font scale when an older visit returns products late', async () => {
  let finish!: (value: UsedProducts) => void;
  const pending = new Promise<UsedProducts>((resolve) => {
    finish = resolve;
  });
  vi.spyOn(api, 'usedProducts').mockReturnValueOnce(pending).mockResolvedValue(list);
  await showProducts('previous');
  expect(Text).not.toHaveBeenCalled();
  await showProducts('current');
  await act(async () => finish({ ...list, products: [wax] }));
  expect(texts()).toEqual([
    expect.objectContaining({
      role: 'status',
      accessibilityLiveRegion: 'polite',
      children: s.usedTitle + ': 0',
    }),
  ]);
  expect(StyleSheet.flatten(texts()[0]!.style)?.lineHeight).toBeUndefined();
  expect(Button).not.toHaveBeenCalled();
  expect(Image).not.toHaveBeenCalled();
});

it('retries a blank product name once and identifies the expanded pickup action by product', async () => {
  const gel = { ...wax, id: 'gel', name: 'Гель', photoId: null };
  const read = vi
    .spyOn(api, 'usedProducts')
    .mockResolvedValueOnce({ ...list, products: [wax, { ...gel, name: '  ' }] })
    .mockResolvedValue({ ...list, products: [wax, gel] });
  await showProducts('past');
  expect(ErrorText).toHaveBeenCalled();
  expect(Image).not.toHaveBeenCalled();
  expect(buttons().map((p) => p.label)).toEqual([t.retry]);
  const retry = buttons()[0]!;
  await act(async () => {
    retry.onPress();
    retry.onPress();
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(vi.mocked(Image).mock.lastCall![0]).toMatchObject({
    accessible: true,
    accessibilityLabel: wax.name,
  });
  const buy = buttons().find((p) => p.a11yLabel === s.buy + ': ' + gel.name)!;
  expect(buy.expanded).toBe(false);
  vi.mocked(Button).mockClear();
  await act(async () => buy.onPress());
  expect(
    buttons()
      .filter((p) => p.label === checkoutCopy.uk.order)
      .map((p) => p.a11yLabel),
  ).toEqual([checkoutCopy.uk.order + ': ' + gel.name]);
  expect(
    buttons()
      .filter((p) => p.expanded)
      .map((p) => p.a11yLabel),
  ).toEqual([s.buy + ': ' + gel.name]);
});
