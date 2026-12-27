import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClientApi, ClientVoucherOrder } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BuyVoucher } from '../src/screens/voucher/BuyVoucher';
import { VoucherOrderScreen } from '../src/screens/voucher/VoucherOrderScreen';
import { buyWords } from '../src/screens/voucher/buyWords';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
  error?: string;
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
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: MockGroup,
  Text: () => null,
  ScrollView: MockGroup,
  AppState: { addEventListener: () => ({ remove: () => {} }) },
}));
jest.mock('../src/screens/SignInScreen', () => ({}));
jest.mock('../src/ui', () => ({
  colors: {},
  Card: MockGroup,
  Heading: () => null,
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
const edit = (name: string, value: string) =>
  act(async () => {
    control(name).onChangeText!(value);
  });
const doubleTap = (button: Control) =>
  act(async () => {
    button.onPress!();
    button.onPress!();
  });
const order: ClientVoucherOrder = {
  id: 'o',
  salonName: 'Studio',
  number: 4821,
  amountGrosze: 20000,
  currency: 'PLN',
  gift: null,
  status: 'waiting',
  createdDate: '2026-12-27',
  expiresDate: '2027-01-10',
};
function setup() {
  const orderVoucher = jest.fn<ClientApi['orderVoucher']>().mockResolvedValue(order);
  const cancelVoucherOrder = jest
    .fn<ClientApi['cancelVoucherOrder']>()
    .mockRejectedValue(new TypeError());
  const api = {
    signedIn: true,
    clientContact: async () => ({ name: null }),
    orderVoucher,
    cancelVoucherOrder,
  } as unknown as ClientApi;
  const props = {
    api,
    t: DICTIONARIES.pl,
    locale: 'pl' as const,
    onBack: jest.fn(),
    onSessionEnded: jest.fn(),
  };
  const buy = (locale: 'pl' | 'ru' = 'pl') =>
    act(async () => {
      root.render(
        createElement(BuyVoucher, {
          ...props,
          locale,
          t: DICTIONARIES[locale],
          signedIn: true,
          onSignedIn: jest.fn(),
          onOrdered: jest.fn(),
          salon: {
            name: 'Studio',
            slug: 'studio',
            currency: 'PLN',
            offer: { presetsGrosze: [20000], minGrosze: 5000, maxGrosze: 200000, validMonths: 12 },
          },
        }),
      );
    });
  return { buy, props, orderVoucher, cancelVoucherOrder };
}
const submit = () => [...controls].find((p) => p.label?.startsWith('Zamów'))!;
it('sends one order for two presses before the busy state renders', async () => {
  const { buy, orderVoucher } = setup();
  await buy();
  await press(w.next);
  await edit(w.yourName, 'Adam');
  await doubleTap(submit());
  expect(orderVoucher).toHaveBeenCalledTimes(1);
});
it('cancels once per confirmation and allows another attempt after failure', async () => {
  const { props, cancelVoucherOrder } = setup();
  await act(async () => {
    root.render(createElement(VoucherOrderScreen, { ...props, order }));
  });
  await press(w.cancel);
  await doubleTap(control(w.cancelYes));
  expect(cancelVoucherOrder).toHaveBeenCalledTimes(1);
  await press(w.cancelYes);
  expect(cancelVoucherOrder).toHaveBeenCalledTimes(2);
});
it('revalidates the current buyer on retry after a network error', async () => {
  const { buy, orderVoucher } = setup();
  orderVoucher.mockRejectedValueOnce(new TypeError());
  await buy();
  await press(w.next);
  await edit(w.yourName, 'Adam');
  await press(submit().label!);
  await edit(w.yourName, '');
  await press(DICTIONARIES.pl.retry);
  expect(orderVoucher).toHaveBeenCalledTimes(1);
  expect(control(w.yourName).error).toBe(w.needName);
});
it('updates a visible gift recipient error when the language changes', async () => {
  const { buy } = setup();
  await buy();
  await press(w.asGift);
  await press(w.next);
  await press(w.next);
  expect(control(w.to).error).toBe(w.needTo);
  await buy('ru');
  expect(control(buyWords.ru.to).error).toBe(buyWords.ru.needTo);
});
it('translates an existing amount error', async () => {
  const { buy } = setup();
  await buy();
  await edit(w.otherAmount, '1');
  await press(w.next);
  expect(control(w.otherAmount).error).toContain('Od ');
  await buy('ru');
  expect(control(buyWords.ru.otherAmount).error).toContain(buyWords.ru.amountRange.split('{')[0]);
});
it('translates an existing buyer error', async () => {
  const { buy } = setup();
  await buy();
  await press(w.next);
  await press(submit().label!);
  expect(control(w.yourName).error).toBe(w.needName);
  await buy('ru');
  expect(control(buyWords.ru.yourName).error).toBe(buyWords.ru.needName);
});
it('translates an existing network error', async () => {
  const { buy, orderVoucher } = setup();
  orderVoucher.mockRejectedValueOnce(new TypeError());
  await buy();
  await press(w.next);
  await edit(w.yourName, 'Adam');
  await press(submit().label!);
  await buy('ru');
  expect([...controls].map((p) => p.children)).toContain(DICTIONARIES.ru.error.network);
});
