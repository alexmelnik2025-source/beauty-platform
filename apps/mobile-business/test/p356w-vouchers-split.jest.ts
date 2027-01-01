import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, isValidElement, useLayoutEffect, type ReactNode } from 'react';
import type { BusinessApi, GiftVoucher } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { VouchersScreen } from '../src/screens/VouchersScreen';
import { splitVoucher, visitMoney } from '../src/checkout';
import { useVoucherBalance, VoucherSplit } from '../src/screens/VoucherSplit';

type Control = {
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  accessibilityState?: { selected: boolean };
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
  Pressable: ControlView,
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
const receipt: GiftVoucher = {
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
  balanceGrosze: 1029,
};
const empty = {
  vouchers: [],
  activeBalanceGrosze: 0,
  expiringSoon: { until: '2027-01-01', count: 0, balanceGrosze: 0 },
};
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: '',
  role: 'manager',
  currency: 'PLN',
} as const;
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
function plain(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(plain).join('');
  if (isValidElement<{ children: ReactNode }>(node)) return plain(node.props.children);
  return String(node ?? '');
}
const lines = () => all().map((c) => plain(c.children));
const money = (amount: number) => visitMoney(amount, salon.currency, 'pl', true);

function Checkout({ api, code, refusal }: { api: BusinessApi; code: string; refusal?: Error }) {
  const { balanceGrosze, error } = useVoucherBalance({
    api,
    salon,
    code,
    visitId: 'visit',
    t,
    refusal,
  });
  if (balanceGrosze === undefined) return createElement(ControlView, { children: error });
  return createElement(VoucherSplit, {
    t,
    locale: 'pl',
    currency: salon.currency,
    balanceGrosze,
    split: splitVoucher(balanceGrosze, 1030, 1030),
    disabled: false,
    setMethod: jest.fn(),
  });
}

it.each<['active' | 'expired', number, string]>([
  ['active', 0, t.checkout.voucherEmpty],
  ['expired', 1029, v.errorExpired],
])(
  'removes the top-up when a newly sold voucher comes back %s with %i grosze after refusal',
  async (status, balanceGrosze, message) => {
    const sell = jest.fn<BusinessApi['sellGiftVoucher']>().mockResolvedValue(receipt);
    const read = jest
      .fn<BusinessApi['visitVoucherBalance']>()
      .mockResolvedValueOnce(receipt)
      .mockResolvedValueOnce({ status, balanceGrosze, validUntil: null });
    const api = {
      giftVouchers: jest
        .fn<BusinessApi['giftVouchers']>()
        .mockResolvedValueOnce(empty)
        .mockResolvedValue({
          ...empty,
          vouchers: [receipt],
          activeBalanceGrosze: receipt.balanceGrosze,
        }),
      voucherOrders: async () => ({ orders: [] }),
      sellGiftVoucher: sell,
      visitVoucherBalance: read,
    } as unknown as BusinessApi;
    await act(async () =>
      root.render(
        createElement(VouchersScreen, { api, salon, t, locale: 'pl', onBack: jest.fn() }),
      ),
    );
    expect(lines()).toContain(v.empty);
    await tap(v.newTitle);
    await act(async () => field(v.amount).onChangeText!('10,29'));
    const press = button(v.sell).onPress!;
    await act(async () => {
      press();
      press();
    });
    expect(sell).toHaveBeenCalledTimes(1);
    expect(sell.mock.calls[0]![2].amountGrosze).toBe(1029);
    expect(lines()).not.toContain(v.empty);
    expect(button(v.show).a11yLabel).toBe(v.show + ' ' + receipt.code);

    const code = receipt.code;
    await act(async () => root.render(createElement(Checkout, { api, code })));
    expect(read.mock.calls[0]!.slice(0, 4)).toEqual([salon.orgId, salon.locationId, 'visit', code]);
    const topUp = fill(t.checkout.topUp, { amount: money(1) });
    expect(lines()).toContain(fill(t.checkout.onVoucher, { amount: money(1029) }));
    expect(lines()).toContain(topUp);
    expect(field(topUp + ': ' + t.checkout.restBy.card)).toBeDefined();

    await act(async () =>
      root.render(createElement(Checkout, { api, code, refusal: new Error() })),
    );
    expect(read).toHaveBeenCalledTimes(2);
    expect(lines()).toContain(message);
    expect(lines()).not.toContain(topUp);
    expect(all().filter((c) => c.accessibilityState)).toHaveLength(0);
  },
);
