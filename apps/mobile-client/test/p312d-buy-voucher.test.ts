import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClientApi, ClientVoucherOrder } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BuyVoucher } from '../src/screens/voucher/BuyVoucher';
import { buyWords } from '../src/screens/voucher/buyWords';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
  style?: { minHeight?: number }[];
  children?: ReactNode;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
function MockGroup({ children }: Control) {
  return children;
}
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (s: unknown) => s },
  View: MockGroup,
  Text: () => null,
  ScrollView: MockGroup,
}));
vi.mock('../src/screens/voucher/GiftCard', () => ({ GiftCard: () => null }));
vi.mock('../src/screens/SignInScreen', () => ({}));
vi.mock('../src/ui', () => ({
  colors: {},
  Card: MockGroup,
  Heading: () => null,
  LoadingCards: () => null,
  ErrorText: MockControl,
  Button: MockControl,
  Pressable: MockControl,
  FieldInput: MockControl,
}));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const w = buyWords.pl;
const control = (name: string) =>
  [...controls].find((p) => p.label === name || p.accessibilityLabel === name)!;
const press = (name: string) =>
  act(async () => {
    control(name).onPress!();
  });
const salon = {
  slug: 'studio',
  name: 'Studio',
  currency: 'PLN',
  visited: true,
  city: 'Warszawa',
  rating: null,
  offer: { presetsGrosze: [20000], minGrosze: 5000, maxGrosze: 200000, validMonths: 12 },
};
const receipt: ClientVoucherOrder = {
  id: 'a',
  number: 1234,
  salonName: 'Studio',
  amountGrosze: 20000,
  currency: 'PLN',
  gift: null,
  status: 'waiting',
  createdDate: '2026-12-28',
  expiresDate: '2027-01-11',
};
async function mount(
  options: { list?: () => Promise<unknown>; contact?: () => Promise<unknown> } = {},
) {
  const orderVoucher = vi.fn<ClientApi['orderVoucher']>().mockResolvedValue(receipt);
  const onOrdered = vi.fn();
  const api = {
    signedIn: true,
    clientContact: options.contact ?? (async () => ({ name: 'Anna' })),
    voucherSalons: options.list,
    orderVoucher,
  } as unknown as ClientApi;
  await act(async () =>
    root.render(
      createElement(BuyVoucher, {
        api,
        t: DICTIONARIES.pl,
        locale: 'pl',
        signedIn: true,
        salon: options.list ? undefined : salon,
        onBack: vi.fn(),
        onSignedIn: vi.fn(),
        onSessionEnded: vi.fn(),
        onOrdered,
      }),
    ),
  );
  return { orderVoucher, onOrdered };
}
const submit = () => press([...controls].find((p) => p.label?.startsWith('Zamów'))!.label!);
const retry = DICTIONARIES.pl.retry;
it('keeps the approved gift and request key when contact arrives after a lost response', async () => {
  let resolve!: (value: unknown) => void;
  const contact = () =>
    new Promise((r) => {
      resolve = r;
    });
  const { orderVoucher } = await mount({ contact });
  orderVoucher.mockRejectedValueOnce(new TypeError());
  await press(w.asGift);
  await press(w.next);
  await act(async () => control(w.to).onChangeText!('Ola'));
  await press(w.next);
  await submit();
  await act(async () => resolve({ name: 'Anna' }));
  await press(retry);
  expect(orderVoucher.mock.calls[1]).toEqual(orderVoucher.mock.calls[0]);
});
it('retries an incomplete receipt with the same key instead of opening a broken payment screen', async () => {
  const { orderVoucher, onOrdered } = await mount();
  orderVoucher.mockResolvedValueOnce({ ...receipt, expiresDate: '' });
  await press(w.next);
  await submit();
  expect(onOrdered).not.toHaveBeenCalled();
  await press(retry);
  expect(orderVoucher.mock.calls[1]).toEqual(orderVoucher.mock.calls[0]);
  expect(onOrdered).toHaveBeenCalledWith(receipt);
});
it.each([
  {},
  { items: [{ ...salon, offer: null }] },
  { items: [{ ...salon, visited: undefined }] },
])('allows retry for an unusable salon list %j', async (bad) => {
  const list = vi
    .fn()
    .mockResolvedValueOnce(bad)
    .mockResolvedValue({ items: [salon] });
  await mount({ list });
  expect(control(retry)).toBeDefined();
  await press(retry);
  expect(control('Studio, Warszawa')).toBeDefined();
});
it('uses the updated offer when picking the same salon again', async () => {
  const list = vi
    .fn()
    .mockResolvedValueOnce({ items: [salon] })
    .mockResolvedValue({
      items: [{ ...salon, offer: { ...salon.offer, presetsGrosze: [30000] } }],
    });
  const { orderVoucher } = await mount({ list });
  await press('Studio, Warszawa');
  await press('‹ ' + w.pickSalon);
  await press('Studio, Warszawa');
  await press(w.next);
  await submit();
  expect(orderVoucher.mock.calls[0]?.[0].amountGrosze).toBe(30000);
});
it('keeps borderless choices at least 44 points tall with an 18 point text line', async () => {
  await mount();
  expect(control(w.self).style?.[0]?.minHeight ?? 0).toBeGreaterThanOrEqual(44);
});
it('names the salon without reading a missing rating as NaN', async () => {
  await mount({ list: async () => ({ items: [{ ...salon, rating: undefined, city: null }] }) });
  expect(control('Studio')).toBeDefined();
});
