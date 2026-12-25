import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { AccessibilityInfo, Platform, Pressable, Text } from 'react-native';
import { ClientApi, type VisitProducts } from '../src/api';
import { formatPrice } from '../src/format';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { BookedProducts } from '../src/screens/booking/BookedProducts';
import { bookingDoneWords } from '../src/screens/booking/bookingDoneWords';
import { StepHeader, StepFooter } from '../src/screens/booking/BookingStepLayout';
import { SoftButton } from '../src/screens/booking/SoftButton';
import { useAnnounceSelection } from '../src/screens/booking/useAnnounceSelection';
import { VisitProductPicker } from '../src/screens/VisitProductsCard';
import { visitProductsWords } from '../src/screens/visitProductsWords';

jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    View: children,
    ScrollView: children,
    Text: jest.fn(() => null),
    Pressable: jest.fn(children),
    ActivityIndicator: () => null,
    StyleSheet: { create: (s: unknown) => s },
    Platform: { OS: 'ios', select: (options: { default: unknown }) => options.default },
    AccessibilityInfo: { announceForAccessibility: jest.fn() },
  };
});
jest.mock('../src/KeyboardSafe', () => ({ useKeyboardFooter: () => ({ inset: 0 }) }));
jest.mock('../src/screens/market/ProductCard', () => ({ ProductPhoto: () => null }));
jest.mock('../src/screens/VisitProductsCard', () => ({
  useVisitQuantity: () => ({}),
  VisitProductPicker: jest.fn(() => null),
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

it.each(LOCALES)(
  'marks the active step and labels both navigation actions in %s',
  async (locale) => {
    const t = DICTIONARIES[locale].book;
    const close = visitProductsWords[locale].close;
    const progress = fill(t.progress, { n: '2' });
    const onBack = jest.fn(),
      onClose = jest.fn();
    const props = { title: t.title, back: t.back, close, onBack, onClose, busy: false };
    await render(
      h(StepHeader, {
        ...props,
        progress,
        steps: [
          { label: t.chooseMaster, current: false },
          { label: t.yourVisit, current: true },
        ],
      }),
    );
    expect(texts()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'heading',
          'aria-level': 1,
          'aria-live': 'polite',
          children: t.title,
        }),
        expect.objectContaining({ 'aria-live': 'polite', children: progress }),
        expect.objectContaining({
          children: t.chooseMaster,
          'aria-current': undefined,
          accessibilityState: { selected: false },
        }),
        expect.objectContaining({
          children: t.yourVisit,
          'aria-current': 'step',
          accessibilityState: { selected: true },
        }),
      ]),
    );
    expect(labels()).toContain('×');
    expect(button(t.back).onPress).toBe(onBack);
    expect(button(close).onPress).toBe(onClose);
    await render(h(StepHeader, { ...props, busy: true }));
    expect(labels()).toEqual([t.back, '×', t.title]);
    for (const label of [t.back, close])
      expect(button(label)).toMatchObject({
        disabled: true,
        accessibilityState: { disabled: true },
      });
  },
);

it.each(LOCALES)(
  'shows service details, discounted payment or just the next action in %s',
  async (locale) => {
    const t = DICTIONARIES[locale].book;
    const price = formatPrice(4000, 'PLN', locale),
      oldPrice = formatPrice(5000, 'PLN', locale);
    const props = { price, details: '45 min', label: t.next, onNext: jest.fn() };
    await render(h(StepFooter, props));
    expect(labels()).toEqual([t.next]);
    expect(button(t.next).onPress).toBe(props.onNext);
    await render(h(StepFooter, { ...props, service: 'Cut', disabled: true }));
    expect(labels()).toEqual([price, 'Cut', '45 min', t.next]);
    expect(button(t.next).disabled).toBe(true);
    const priceLabel = oldPrice + ' → ' + price;
    await render(
      h(StepFooter, { ...props, paymentHint: t.salonPayment, oldPrice, priceLabel, busy: true }),
    );
    expect(texts()).toContainEqual(
      expect.objectContaining({
        role: 'group',
        accessibilityLabel: priceLabel,
        children: [expect.anything(), price],
      }),
    );
    expect(labels()).toContain(t.salonPayment);
    expect(button(t.next).accessibilityState).toMatchObject({ busy: true, disabled: true });
  },
);

it.each(LOCALES)(
  'keeps the short button caption with a longer accessible name in %s',
  async (locale) => {
    const label = DICTIONARIES[locale].book.editContact;
    const onPress = jest.fn();
    await render(h(SoftButton, { label, onPress }));
    expect(button(label).onPress).toBe(onPress);
    const a11yLabel = bookingDoneWords[locale].change;
    await render(h(SoftButton, { label, onPress, a11yLabel, disabled: true, danger: true }));
    expect(labels()).toEqual([label]);
    expect(button(a11yLabel)).toMatchObject({
      disabled: true,
      accessibilityState: { disabled: true },
    });
  },
);

function Selection({ value }: { value: string }) {
  useAnnounceSelection(value);
  return null;
}
it.each(['ios', 'android', 'web'] as const)(
  'announces changed nonempty selections only on native (%s)',
  async (os) => {
    jest.replaceProperty(Platform, 'OS', os);
    const values = LOCALES.map((locale) => DICTIONARIES[locale].book.chooseMaster);
    for (const value of ['', ...values.flatMap((v) => [v, v, ''])])
      await act(async () => root.render(h(Selection, { value })));
    expect(jest.mocked(AccessibilityInfo.announceForAccessibility).mock.calls).toEqual(
      os === 'web' ? [] : values.map((v) => [v]),
    );
  },
);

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
function booking(locale: (typeof LOCALES)[number]) {
  const client = new ClientApi('', { get: async () => null, set: async () => {} });
  return {
    client,
    api: client,
    t: DICTIONARIES[locale],
    locale,
    visitId: 'visit',
    chosen: [] as string[],
    result: null,
    nameOf: (id: string) => (id === 'oil' ? 'Oil' : undefined),
    disabled: false,
  };
}
it.each(LOCALES)(
  'waits for reservations, groups pieces and identifies missing products in %s',
  async (locale) => {
    const props = { ...booking(locale), chosen: ['wax', 'wax', 'oil', 'oil'] };
    const read = jest.spyOn(props.api, 'visitProducts').mockResolvedValue({
      ...empty,
      canChange: true,
      totalGrosze: 2000,
      reservations: [wax, { ...wax, id: 'b' }],
    });
    await render(h(BookedProducts, props));
    expect(read).not.toHaveBeenCalled();
    const status = { role: 'status', 'aria-live': 'polite' };
    expect(texts()).toContainEqual(
      expect.objectContaining({ ...status, children: props.t.visitProducts.reserving }),
    );
    await render(h(BookedProducts, { ...props, result: { confirmed: 2, unconfirmed: 2 } }));
    expect(read).toHaveBeenCalledWith('visit');
    const words = bookingDoneWords[locale];
    expect(texts()).toContainEqual(
      expect.objectContaining({ role: 'heading', 'aria-level': 2, children: words.reserved }),
    );
    expect(labels()).toContain('Wax × 2');
    expect(labels()).toContain(
      fill(visitProductsWords[locale].payment, { amount: formatPrice(2000, 'PLN', locale) }),
    );
    expect(texts()).toContainEqual(
      expect.objectContaining({
        ...status,
        children: fill(props.t.visitProducts.reserveUnconfirmed, { n: '2 (Oil × 2)' }),
      }),
    );
    const change = button(words.change);
    jest.mocked(Text).mockClear();
    await act(async () => change.onPress!({} as never));
    expect(VisitProductPicker).toHaveBeenCalledTimes(1);
    expect(texts().some((p) => p.role === 'status')).toBe(false);
  },
);
it('renders nothing after loading an empty visit', async () => {
  const props = booking('pl');
  const read = jest.spyOn(props.api, 'visitProducts').mockResolvedValue(empty);
  await render(h(BookedProducts, props));
  expect(read).toHaveBeenCalledWith('visit');
  expect(texts()).toEqual([]);
  expect(Pressable).not.toHaveBeenCalled();
});

it('retries a failed read and totals only active reservations', async () => {
  const props = {
    ...booking('en'),
    chosen: ['wax', 'oil', 'oil'],
    result: { confirmed: 3, unconfirmed: 0 },
  };
  let finish!: (data: VisitProducts) => void;
  const pending = new Promise<VisitProducts>((resolve) => {
    finish = resolve;
  });
  const read = jest
    .spyOn(props.api, 'visitProducts')
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(pending);
  const data: VisitProducts = {
    ...empty,
    totalGrosze: 3000,
    reservations: [
      wax,
      { ...wax, id: 'b', productId: 'oil', name: 'Oil', quantity: 2, totalGrosze: 2000 },
      { ...wax, id: 'c', status: 'cancelled' },
      { ...wax, id: 'd', status: 'handed', name: 'Gel' },
    ],
  };
  await render(h(BookedProducts, props));
  expect(labels()).toContain('✓ ' + fill(props.t.visitProducts.brought, { n: '3' }));
  const retry = button(props.t.retry);
  await act(async () => retry.onPress!({} as never));
  jest.mocked(Text).mockClear();
  jest.mocked(Pressable).mockClear();
  await act(async () => finish(data));
  expect(read.mock.calls).toEqual([['visit'], ['visit']]);
  const money = (n: number) => formatPrice(n, 'PLN', 'en');
  expect(labels()).toEqual([
    bookingDoneWords.en.reserved,
    'Wax × 1',
    money(1000),
    'Oil × 2',
    money(2000),
    fill(visitProductsWords.en.payment, { amount: money(3000) }),
  ]);
  expect(Pressable).not.toHaveBeenCalled();
});
