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
  gift: { to: 'Ola', from: null, message: null },
  status: 'waiting',
  createdDate: '2026-12-28',
  expiresDate: '2027-01-11',
};

it('retries the approved unsigned gift exactly once after a late contact response', async () => {
  const contact = Promise.withResolvers<{ name: string }>();
  const clientContact = vi.fn(() => contact.promise);
  const orderVoucher = vi
    .fn<ClientApi['orderVoucher']>()
    .mockRejectedValueOnce(new TypeError('Lost response'))
    .mockResolvedValueOnce(receipt);
  const onOrdered = vi.fn();
  const api = { signedIn: true, clientContact, orderVoucher } as unknown as ClientApi;
  await act(async () =>
    root.render(
      createElement(BuyVoucher, {
        api,
        t: DICTIONARIES.pl,
        locale: 'pl',
        signedIn: true,
        salon,
        onBack: vi.fn(),
        onSignedIn: vi.fn(),
        onSessionEnded: vi.fn(),
        onOrdered,
      }),
    ),
  );
  expect(clientContact).toHaveBeenCalledOnce();
  await press(w.asGift);
  await press(w.next);
  await act(async () => control(w.to).onChangeText!('Ola'));
  await press(w.next);
  await press([...controls].find((p) => p.label?.startsWith('Zamów'))!.label!);

  expect(onOrdered).not.toHaveBeenCalled();
  expect(orderVoucher).toHaveBeenCalledOnce();
  const first = structuredClone(orderVoucher.mock.calls[0]!);
  expect(first[0]).toStrictEqual({
    slug: 'studio',
    amountGrosze: 20000,
    gift: { to: 'Ola', from: null, message: null },
  });
  expect(first[1]).toMatch(/\S/);

  await act(async () => contact.resolve({ name: 'Anna' }));
  await press(DICTIONARIES.pl.retry);
  expect(orderVoucher.mock.calls).toStrictEqual([first, first]);
  expect(onOrdered.mock.calls).toStrictEqual([[receipt]]);
});
