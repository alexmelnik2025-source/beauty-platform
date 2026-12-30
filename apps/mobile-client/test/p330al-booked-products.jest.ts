import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Pressable, Text } from 'react-native';
import { ClientApi, type VisitProducts } from '../src/api';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { BookedProducts } from '../src/screens/booking/BookedProducts';
jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    View: children,
    ScrollView: children,
    Text: jest.fn(() => null),
    Pressable: jest.fn(children),
    ActivityIndicator: () => null,
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
    StyleSheet: { create: (s: unknown) => s },
    Platform: { OS: 'ios', select: (options: { default: unknown }) => options.default },
  };
});
jest.mock('../src/KeyboardSafe', () => ({ useKeyboardFooter: () => ({ inset: 0 }) }));
jest.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
jest.mock('../src/screens/VisitProductsCard', () => ({
  useVisitQuantity: () => ({}),
  VisitProductPicker: () => null,
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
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
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
async function render(node: ReactNode) {
  jest.clearAllMocks();
  await act(async () => root.render(node));
}
const texts = () => jest.mocked(Text).mock.calls.map(([props]) => props);
const labels = () =>
  texts().map(({ children }) => (Array.isArray(children) ? children.join('') : children));
function button(label: string) {
  const props = jest
    .mocked(Pressable)
    .mock.calls.find(([p]) => p.accessibilityLabel === label)?.[0];
  expect(props).toMatchObject({ accessibilityRole: 'button', accessibilityLabel: label });
  return props!;
}

const empty: VisitProducts = {
  currency: 'PLN',
  totalGrosze: 0,
  reservations: [],
  available: [],
  canChange: false,
};
const wax = {
  id: 'a',
  productId: 'wax',
  name: 'Wax',
  status: 'reserved',
  quantity: 1,
  unitPriceGrosze: 1000,
  totalGrosze: 1000,
  photoId: null,
  createdAt: '2026-01-01T10:00:00Z',
} as const;

function booking(locale: (typeof LOCALES)[number] = 'pl') {
  const client = new ClientApi('', { get: async () => null, set: async () => {} });
  return {
    client,
    api: client,
    t: DICTIONARIES[locale],
    locale,
    visitId: 'visit',
    chosen: ['wax', 'wax'],
    result: { confirmed: 1, unconfirmed: 1 },
    nameOf: () => 'Wax',
    disabled: false,
  };
}

it.each(LOCALES)('announces all missing pieces for a valid empty list in %s', async (locale) => {
  const props = booking(locale);
  jest.spyOn(props.api, 'visitProducts').mockResolvedValue(empty);
  await render(h(BookedProducts, props));
  expect(texts().at(-1)).toMatchObject({
    role: 'status',
    'aria-live': 'polite',
    children: fill(props.t.visitProducts.reserveUnconfirmed, { n: '2 (Wax × 2)' }),
  });
  expect(Pressable).not.toHaveBeenCalled();
});

it.each<[string, unknown]>([
  ['missing list', null],
  ['missing available', { reservations: [] }],
  ['null reservation', { ...empty, reservations: [wax, null] }],
  ['missing quantity', { ...empty, reservations: [{ ...wax, quantity: undefined }] }],
  ['missing amount', { ...empty, reservations: [{ ...wax, totalGrosze: undefined }] }],
  ['missing status', { ...empty, reservations: [{ ...wax, status: undefined }] }],
  ['null offer', { ...empty, canChange: true, available: [null] }],
  ['incomplete offer', { ...empty, canChange: true, available: [{ available: true }] }],
])('keeps the booking result and retries once for %s', async (_, response) => {
  const props = booking();
  let finish!: (list: VisitProducts) => void;
  const read = jest
    .spyOn(props.api, 'visitProducts')
    .mockResolvedValueOnce(response as VisitProducts)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
  await render(h(BookedProducts, props));
  const retry = button(props.t.retry);
  expect(labels()).toContain(
    '✓ ' +
      fill(props.t.visitProducts.brought, { n: '1' }) +
      ' ' +
      fill(props.t.visitProducts.reserveUnconfirmed, { n: '1' }),
  );
  expect(labels()).not.toContain('Wax × 1');
  jest.clearAllMocks();
  await act(async () => {
    retry.onPress!({} as never);
    retry.onPress!({} as never);
  });
  expect(read.mock.calls).toEqual([['visit']]);
  jest.clearAllMocks();
  await act(async () => finish({ ...empty, reservations: [wax], totalGrosze: 1000 }));
  expect(labels()).toContain('Wax × 1');
  expect(labels()).toContain(fill(props.t.visitProducts.reserveUnconfirmed, { n: '1 (Wax × 1)' }));
  expect(Pressable).not.toHaveBeenCalled();
});

it('ignores a late list after leaving the booking', async () => {
  const props = booking();
  let finish!: (list: VisitProducts) => void;
  jest.spyOn(props.api, 'visitProducts').mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await render(h(BookedProducts, props));
  await render(null);
  await act(async () => finish({ ...empty, reservations: [wax] }));
  expect(texts()).toEqual([]);
});
