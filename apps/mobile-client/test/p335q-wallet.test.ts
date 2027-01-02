import { act, createElement, type ReactNode } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ClientApi,
  type ClientLoyaltyCard,
  type ClientVoucher,
  type ClientVoucherOrder,
} from '../src/api';
import { referralWords } from '../src/referralWords';
import { DICTIONARIES, fill } from '../src/i18n';
import { BonusesView } from '../src/screens/BonusesView';
import { VouchersView } from '../src/screens/VouchersView';
import { walletWords } from '../src/screens/walletWords';
import { Button, FieldInput, Pressable } from '../src/ui';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: vi.fn(() => null),
  View: vi.fn(({ children }: { children: ReactNode }) => children),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/ui', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: vi.fn(() => null),
  FieldInput: vi.fn(() => null),
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  colors: {},
}));
vi.mock('../src/QrView', () => ({ QrView: () => null }));
// The leaf controls render no DOM. React still owns effects, updates and unmounting.
const { createRoot } = await vi.importActual<{
  createRoot(container: unknown): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
function createTestRoot() {
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  return createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
}
let root: ReturnType<typeof createTestRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  root = createTestRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.pl;
const w = walletWords.pl;
const labels = () => vi.mocked(Text).mock.calls.map(([p]) => p.children);
vi.mock('../src/screens/useLargeText', () => import('../src/screens/useLargeText.native'));

const voucher: ClientVoucher = {
  id: 'v',
  salonName: 'Studio',
  code: 'ABCD1234',
  currency: 'PLN',
  amountGrosze: 10001,
  balanceGrosze: 1,
  status: 'active',
  soldDate: '2026-12-01',
  validUntil: null,
  orderId: null,
  gift: null,
  canGive: false,
  uses: [{ id: 'u', date: '2026-12-02', amountGrosze: 10000, serviceName: null }],
};
const card = {
  organization: { id: 's', name: 'Studio' },
  bookingSlug: 'studio',
  enabled: true,
  currency: 'PLN',
  balance: 10.01,
};
const button = (label: string) =>
  vi.mocked(Button).mock.calls.findLast(([p]) => p.label === label || p.a11yLabel === label)![0];
const press = (label: string) =>
  act(async () => {
    button(label).onPress();
  });
const progress = () => vi.mocked(View).mock.calls.find(([p]) => p.role === 'progressbar')![0];
const amounts = () => labels().map((value) => String(value).replace(/\s/g, ' '));

async function bonuses(items: unknown) {
  await act(async () =>
    root.render(
      createElement(BonusesView, {
        t,
        locale: 'pl',
        items: items as ClientLoyaltyCard[],
        onBook: vi.fn(),
      }),
    ),
  );
}
async function vouchers(items: unknown = [], orders: unknown = []) {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const add = vi.spyOn(api, 'addVoucher');
  const onAdded = vi.fn();
  await act(async () =>
    root.render(
      createElement(VouchersView, {
        t,
        locale: 'pl',
        items: items as ClientVoucher[],
        orders: orders as ClientVoucherOrder[],
        api,
        onAdded,
        onOrder: vi.fn(),
        onBuy: vi.fn(),
        onSessionEnded: vi.fn(),
      }),
    ),
  );
  return { add, onAdded };
}

it('keeps empty wallet actions available when lists are missing', async () => {
  await bonuses(null);
  expect(labels()).toContain(t.bonuses.empty);
  await vouchers(undefined, null);
  expect(labels()).toContain(w.empty);
  expect(button(w.add).expanded).toBe(false);
});

it('preserves the balance and purchase when the code and some uses are missing', async () => {
  await vouchers([null, { ...voucher, code: null, uses: [null, ...voucher.uses] }], [null]);
  expect(amounts()).toEqual(expect.arrayContaining(['0,01 zł', '100,01 zł', '−100 zł']));
  expect(Pressable).not.toHaveBeenCalled();
});

it('announces the last grosz and only the code suffix with a stacked header at 200%', async () => {
  await vouchers([voucher]);
  expect(progress().accessibilityLabel?.replace(/\s/g, ' ')).toMatch(/0,01 zł.*100,01 zł/);
  expect(progress()['aria-valuenow']).toBeGreaterThan(0);
  expect(vi.mocked(Pressable).mock.lastCall![0].accessibilityLabel).toBe(
    fill(w.showCode, { end: '1234' }),
  );
  expect(useWindowDimensions()).toMatchObject({ width: 320, fontScale: 2 });
  expect(
    vi
      .mocked(View)
      .mock.calls.some(
        ([p]) => Array.isArray(p.style) && p.style.some((s) => s?.flexDirection === 'column'),
      ),
  ).toBe(true);
});

it('keeps valid cards alongside incomplete salons and coupons', async () => {
  await bonuses([
    null,
    {},
    {
      ...card,
      coupons: [
        null,
        { id: 'c', code: 'SAVE', kind: 'discount_percent', discountPercent: 5, status: 'active' },
      ],
      tier: { current: {} },
    },
  ]);
  expect(amounts()).toContain('10,01 zł');
  expect(labels()).toContain(t.bonuses.coupon.active);
  expect(amounts().join(' ')).not.toContain('{name}');
});

it('reads exact bonus amounts and opens a partial ledger without losing signed entries', async () => {
  await bonuses([
    {
      ...card,
      spending: { minimumBalance: 10.02, missing: 0.01, percent: 40 },
      history: [null, { id: 'h', points: 0.01, type: 'earn', createdAt: '2026-12-01T10:00:00Z' }],
    },
  ]);
  expect(progress().accessibilityLabel?.replace(/\s/g, ' ')).toMatch(/10,01 zł.*10,02 zł/);
  expect(button(t.bonuses.book).a11yLabel).toBe(t.bonuses.book + ': Studio');
  await press(t.bonuses.showHistory);
  expect(amounts()).toContain('+0,01 zł');
});

async function form() {
  const result = await vouchers();
  await press(w.add);
  await act(async () => vi.mocked(FieldInput).mock.lastCall![0].onChangeText!('abcd 1234'));
  return result;
}
it('retries incomplete add responses without reporting success or submitting twice', async () => {
  const { add, onAdded } = await form();
  add
    .mockResolvedValueOnce({ voucher: {} as ClientVoucher, chooseSalon: [] })
    .mockResolvedValueOnce({ voucher: null, chooseSalon: [{ name: 'Studio', locationId: '' }] })
    .mockResolvedValueOnce({ voucher, chooseSalon: [] });
  const submit = button(w.submit);
  await act(async () => {
    submit.onPress();
    submit.onPress();
  });
  expect(add).toHaveBeenCalledTimes(1);
  expect(onAdded).not.toHaveBeenCalled();
  expect(labels()).not.toContain(w.added);
  await press(t.retry);
  expect(labels()).not.toContain(w.chooseSalon);
  await press(t.retry);
  expect(add).toHaveBeenLastCalledWith('ABCD1234', undefined);
  expect(onAdded).toHaveBeenCalledExactlyOnceWith(voucher);
});

it('ignores a late add response after leaving the wallet', async () => {
  const { add, onAdded } = await form();
  let finish!: () => void;
  add.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ voucher, chooseSalon: [] });
      }),
  );
  await press(w.submit);
  await act(async () => root.render(null));
  await act(async () => finish());
  expect(onAdded).not.toHaveBeenCalled();
});

it('labels referral actions by salon and keeps one-grosz rewards through a failed copy and retry', async () => {
  const copy = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText: copy } });
  const r = referralWords.pl;
  await bonuses([
    {
      ...card,
      referral: {
        code: 'ANNA7K2M',
        rewardGrosze: 101,
        friends: [null, { status: 'rewarded', rewardGrosze: 1 }],
      },
    },
  ]);
  expect(amounts()).toContain('+0,01 zł');
  expect(amounts().join(' ')).toContain('1,01 zł');
  expect(button(r.share).a11yLabel).toBe(r.share + ': ' + r.title + ', Studio');
  expect(button(r.copy).a11yLabel).toBe(r.copy + ': ' + r.link + ', Studio');
  await press(r.copy);
  expect(labels()).toContain(fill(r.failed, { code: 'ANNA7K2M' }));
  await press(r.copy);
  expect(labels()).toContain(r.linkCopied);
});

it('opens bonus details even when an extra rule is missing', async () => {
  await bonuses([{ ...card, bonuses: [null, { name: 'Welcome', extraPoints: 0.01 }] }]);
  await press(t.catalog.more);
  expect(labels()).toContain('Welcome');
  expect(amounts()).toContain('+0,01 zł');
});
