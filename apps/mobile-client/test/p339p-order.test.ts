import { act, createElement, type ReactNode, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ClientApi, ClientVoucherOrder } from '../src/api';
import { formatPrice } from '../src/format';
import { DICTIONARIES, fill } from '../src/i18n';
import { BuyVoucher } from '../src/screens/voucher/BuyVoucher';
import { buyWords } from '../src/screens/voucher/buyWords';

const buttons = new Map<string, () => void>();
function Button({ label, onPress }: { label: string; onPress: () => void }) {
  useLayoutEffect(() => {
    buttons.set(label, onPress);
    return () => {
      buttons.delete(label);
    };
  }, [label, onPress]);
  return null;
}
function Group({ children }: { children: ReactNode }) {
  return children;
}
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (s: unknown) => s },
  View: Group,
  ScrollView: Group,
  Text: () => null,
}));
vi.mock('../src/screens/SignInScreen', () => ({}));
vi.mock('../src/screens/voucher/GiftCard', () => ({ GiftCard: () => null }));
vi.mock('../src/ui', () => ({
  colors: {},
  Button,
  Card: Group,
  Heading: () => null,
  Pressable: () => null,
  FieldInput: () => null,
  ErrorText: () => null,
}));

const order: ClientVoucherOrder = {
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
afterEach(() => {
  vi.unstubAllGlobals();
});

it.each(['success', 'failure'])(
  'submits once on double tap and ignores late %s after leaving',
  async (outcome) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('window', {});
    const ownerDocument = Object.assign(new EventTarget(), {
      defaultView: { HTMLIFrameElement: class {} },
    });
    const root = createRoot(
      Object.assign(new EventTarget(), {
        nodeType: 1,
        tagName: 'DIV',
        ownerDocument,
      }) as unknown as Element,
    );
    let finish!: () => void;
    const pending = new Promise<ClientVoucherOrder>((resolve, reject) => {
      finish = () => (outcome === 'success' ? resolve(order) : reject(new TypeError()));
    });
    const orderVoucher = vi.fn(() => pending);
    const api = { signedIn: true, clientContact: async () => ({ name: 'Anna' }), orderVoucher };
    const onOrdered = vi.fn();
    const onSessionEnded = vi.fn();
    const words = buyWords.pl;
    try {
      await act(async () =>
        root.render(
          createElement(BuyVoucher, {
            api: api as unknown as ClientApi,
            t: DICTIONARIES.pl,
            locale: 'pl',
            signedIn: true,
            salon: {
              slug: 'studio',
              name: 'Studio',
              currency: 'PLN',
              offer: {
                presetsGrosze: [20000],
                minGrosze: 5000,
                maxGrosze: 200000,
                validMonths: 12,
              },
            },
            onBack: vi.fn(),
            onSignedIn: vi.fn(),
            onOrdered,
            onSessionEnded,
          }),
        ),
      );
      await act(async () => buttons.get(words.next)!());
      const submit = buttons.get(fill(words.order, { amount: formatPrice(20000, 'PLN', 'pl') }))!;
      await act(async () => {
        submit();
        submit();
      });
      expect(orderVoucher).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => root.unmount());
    }
    api.signedIn = false;
    await act(async () => finish());
    expect(onOrdered).not.toHaveBeenCalled();
    expect(onSessionEnded).not.toHaveBeenCalled();
  },
);
