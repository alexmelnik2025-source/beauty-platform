import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi, GiftVoucher } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { VouchersScreen } from '../src/screens/VouchersScreen';

type Control = {
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityLiveRegion?: string;
  children?: ReactNode;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  onLayout?: (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
  multiline?: boolean;
  numberOfLines?: number;
  disabled?: boolean;
  value?: string;
  error?: string;
};
const controls = new Set<Control>();
function ControlView(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function Group({ children }: Control) {
  return children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  View: Group,
  Text: ControlView,
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: ControlView,
  ErrorText: ControlView,
  Card: Group,
  Heading: ControlView,
}));
jest.mock('../src/FormScrollView', () => ({ FormScrollView: Group }));
jest.mock('../src/formFields', () => ({ FormField: ControlView }));
jest.mock('../src/screens/VisitVoucherSection', () => ({}));
jest.mock('../src/screens/PaymentMethodPicker', () => ({ PaymentMethodPicker: () => null }));

const t = DICTIONARIES.pl;
const v = t.vouchers;
const card: GiftVoucher = {
  recipient: null,
  note: null,
  paymentMethod: null,
  soldByName: null,
  cancelledAt: null,
  id: 'a',
  code: 'ABCD1234',
  status: 'active',
  soldDate: '2026-12-01',
  validUntil: null,
  amountGrosze: 1029,
  balanceGrosze: 1,
};
const empty = {
  vouchers: [],
  activeBalanceGrosze: 0,
  expiringSoon: { until: '2027-01-01', count: 0, balanceGrosze: 0 },
};
const ledger = { ...empty, vouchers: [card], activeBalanceGrosze: 1 };
const receipt = { ...card, balanceGrosze: 1029 };
let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const all = () => [...controls];
const field = (name: string) => all().find((c) => c.accessibilityLabel === name)!;
const button = (name: string) => all().find((c) => c.label === name)!;
const tap = async (label: string) =>
  act(async () => {
    button(label).onPress!();
  });
async function open(read = jest.fn<() => Promise<unknown>>().mockResolvedValue(empty)) {
  const sell = jest.fn<BusinessApi['sellGiftVoucher']>();
  const api = {
    giftVouchers: read,
    voucherOrders: async () => ({ orders: [] }),
    sellGiftVoucher: sell,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(VouchersScreen, {
        api,
        t,
        locale: 'pl',
        onBack: jest.fn(),
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: 'loc',
          locationName: 'Salon',
          city: '',
          role: 'manager',
          currency: 'PLN',
        },
      }),
    ),
  );
  return sell;
}
async function enter(amount: string) {
  await tap(v.newTitle);
  await act(async () => field(v.amount).onChangeText!(amount));
}
it('announces an empty ledger and wraps the code input after enlarged label layout', async () => {
  await open();
  expect(all().find((c) => c.children === v.empty)?.accessibilityLiveRegion).toBe('polite');
  expect(field(v.code).multiline).toBe(false);
  const label = all().find((c) => c.children === v.code)!;
  await act(async () =>
    label.onLayout!({ nativeEvent: { layout: { width: 320 - 40, height: 14 * 2 } } }),
  );
  expect(field(v.code)).toMatchObject({ multiline: true, numberOfLines: 3 });
});
it('retries an incomplete row and shows the last grosz with code-specific actions', async () => {
  const read = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce({ ...ledger, vouchers: [{ ...card, balanceGrosze: undefined }] })
    .mockResolvedValue(ledger);
  await open(read);
  expect(button(v.show)).toBeUndefined();
  await tap(t.retry);
  expect(read).toHaveBeenCalledTimes(2);
  expect(button(v.show).a11yLabel).toBe(v.show + ' ' + card.code);
  expect(button(v.cancel).a11yLabel).toBe(v.cancel + ' ' + card.code);
  expect(
    all().some(
      (c) =>
        typeof c.children === 'string' &&
        c.children.includes('0,01') &&
        c.children.includes('10,29'),
    ),
  ).toBe(true);
});
it('rejects fractions of a grosz and submits 10,29 only once for two simultaneous taps', async () => {
  const sell = await open();
  sell.mockResolvedValue(receipt);
  await enter('10,291');
  await tap(v.sell);
  expect(field(v.amount).error).toBe(v.wrongAmount);
  expect(sell).not.toHaveBeenCalled();
  await act(async () => field(v.amount).onChangeText!('10,29'));
  const press = button(v.sell).onPress!;
  await act(async () => {
    press();
    press();
  });
  expect(sell).toHaveBeenCalledTimes(1);
  expect(sell.mock.calls[0]![2].amountGrosze).toBe(1029);
  expect(all().some((c) => c.children === fill(v.sold, { code: card.code }))).toBe(true);
});
it.each([{ code: '' }, { amountGrosze: 1028 }])(
  'keeps the draft and retry key for an invalid receipt %j',
  async (invalid) => {
    const sell = await open();
    sell.mockResolvedValueOnce({ ...receipt, ...invalid }).mockResolvedValue(receipt);
    await enter('10.29');
    await tap(v.sell);
    expect(field(v.amount).value).toBe('10.29');
    expect(button(v.sell).disabled).toBe(true);
    await tap(v.checkedList);
    await tap(v.sell);
    expect(sell.mock.calls[0]![3]).toBeTruthy();
    expect(sell.mock.calls[1]).toEqual(sell.mock.calls[0]);
    expect(field(v.amount).value).toBe('');
  },
);
it('does not reload a closed screen when a sale finishes late', async () => {
  const read = jest.fn<() => Promise<unknown>>().mockResolvedValue(empty);
  const sell = await open(read);
  let finish!: () => void;
  sell.mockReturnValue(
    new Promise((resolve) => {
      finish = () => resolve(receipt);
    }),
  );
  await enter('10,29');
  await tap(v.sell);
  await act(async () => root.render(null));
  await act(async () => finish());
  expect(read).toHaveBeenCalledTimes(1);
});
