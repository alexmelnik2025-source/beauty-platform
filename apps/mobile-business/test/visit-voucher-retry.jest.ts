import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode, useLayoutEffect } from 'react';
import { ApiError, type BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VisitVoucherSection } from '../src/screens/VisitVoucherSection';

type Control = {
  label?: string;
  accessibilityLabel?: string;
  children?: ReactNode;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
};
const controls = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: ({ children }: Control) => children,
  Text: MockControl,
  TextInput: MockControl,
}));
jest.mock('../src/ui', () => ({ colors: {}, Button: MockControl, ErrorText: MockControl }));

const t = DICTIONARIES.pl;
const v = t.vouchers;
const press = (label: string) =>
  act(async () => [...controls].find((c) => c.onPress && c.label === label)!.onPress!());
const input = (label: string, text: string) =>
  act(async () => [...controls].find((c) => c.accessibilityLabel === label)!.onChangeText!(text));
const shown = (label: string) => [...controls].some((c) => c.label === label);

type Use = { id: string; amountGrosze: number; undoneDate: string | null };
let uses: Use[];
let balanceGrosze: number;
const keys: (string | undefined)[] = [];
/** What becomes of the next payments; without an entry it is taken and answered. */
let outcomes: ('lost' | 'taken, answer lost' | 'refused')[];
const payment = (use: Use) => ({ ...use, voucherId: 'voucher', code: 'ABCD2345' });
const api = {
  visitVoucherPayments: async () => ({
    totalGrosze: uses.reduce((sum, use) => sum + (use.undoneDate ? 0 : use.amountGrosze), 0),
    payments: uses.map(payment),
  }),
  giftVoucherByCode: async () => ({
    voucher: { id: 'voucher', status: balanceGrosze ? 'active' : 'used', balanceGrosze },
    uses: uses.map((use) => ({ ...payment(use), appointmentId: 'visit' })),
  }),
  redeemGiftVoucher: async (...args: unknown[]) => {
    keys.push(args[6] as string | undefined);
    const outcome = outcomes.shift();
    if (outcome === 'lost') throw new Error('offline');
    if (outcome === 'refused') throw new ApiError(409, '', 'VOUCHER_BALANCE');
    uses = [...uses, { id: `use-${keys.length}`, amountGrosze: 1000, undoneDate: null }];
    balanceGrosze -= 1000;
    if (outcome) throw new Error('offline');
    return { voucher: { balanceGrosze }, uses: [] };
  },
} as unknown as BusinessApi;

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(async () => {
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
  uses = [];
  balanceGrosze = 5000;
  outcomes = [];
  keys.length = 0;
  const salon = {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'loc',
    locationName: 'Salon',
    city: '',
    role: 'staff',
    currency: 'PLN',
  } as const;
  await act(async () =>
    root.render(
      createElement(VisitVoucherSection, {
        api,
        t,
        salon,
        locale: 'pl',
        appointmentId: 'visit',
        toPayGrosze: 9000,
        serviceName: 'Strzyżenie',
      }),
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
});

async function fill() {
  await press(v.visitOpen);
  await input(v.code, 'ABCD2345');
  await input(v.payAmount, '10');
}

it('sends a payment without an answer again with the same key, the next one with a new key', async () => {
  outcomes = ['lost', 'lost'];
  await fill();
  await press(v.pay);
  await press(v.pay);
  await press(v.pay);
  expect(uses).toHaveLength(1);
  await fill();
  await press(v.pay);
  expect(uses).toHaveLength(2);
  expect(keys[0]).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).toBe(keys[0]);
  expect(keys[3]).not.toBe(keys[0]);
});

it('starts a new payment once the list shows the unanswered one, also after it was undone', async () => {
  outcomes = ['taken, answer lost'];
  await fill();
  await press(v.pay);
  expect(shown(v.pay)).toBe(false);
  uses = uses.map((use) => ({ ...use, undoneDate: '2026-12-27' }));
  await fill();
  await press(v.pay);
  expect(keys).toHaveLength(2);
  expect(keys[1]).not.toBe(keys[0]);
});

it('does not pay again when the voucher itself shows the unanswered payment', async () => {
  outcomes = ['lost'];
  await fill();
  await press(v.pay);
  // It reached the server after the list was read, and it was all the voucher had.
  uses = [{ id: 'late', amountGrosze: 1000, undoneDate: null }];
  balanceGrosze = 0;
  await press(v.pay);
  expect(keys).toHaveLength(1);
  expect(shown(v.pay)).toBe(false);
});

it('a refused payment does not lend its key to the next one', async () => {
  outcomes = ['refused'];
  await fill();
  await press(v.pay);
  await press(v.pay);
  expect(keys[1]).not.toBe(keys[0]);
});
