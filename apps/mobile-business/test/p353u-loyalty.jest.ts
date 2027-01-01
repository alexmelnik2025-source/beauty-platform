import { StyleSheet, type ViewStyle } from 'react-native';
import { LoyaltySpendSheet } from '../src/screens/LoyaltySpendSheet';
import { loyaltyWords } from '../src/loyaltyWords';
import { loyaltyMoney, type CashbackForm } from '../src/loyalty';
import { VisitCheckout } from '../src/screens/VisitCheckout';
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, Fragment, useLayoutEffect, type ReactNode } from 'react';
import { ApiError, BusinessApi, type LoyaltyTiers, type AppointmentDetail } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { TiersSection } from '../src/screens/TiersSection';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: string;
  style?: (state: { pressed: boolean }) => ViewStyle;
  'aria-checked'?: boolean;
  disabled?: boolean;
  value?: string;
  onChangeText?: (text: string) => void;
  onPress?: () => void | Promise<void>;
};
const mounted = new Set<Control>();
function useControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
}
function MockText(props: Control) {
  useControl(props);
  return null;
}
function MockView(props: Control) {
  useControl(props);
  return props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  BackHandler: { addEventListener: () => ({ remove: jest.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  View: MockView,
  Modal: MockView,
  KeyboardAvoidingView: MockView,
  ScrollView: MockView,
  Pressable: MockView,
  Text: MockText,
  TextInput: MockText,
  ActivityIndicator: () => null,
}));
const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: {
      HTMLIFrameElement: class {},
      innerWidth: 320,
      innerHeight: 640,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function control(label: string) {
  const matches = [...mounted].filter((p) => p.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}
function press(label: string) {
  return act(async () => {
    await control(label).onPress!();
  });
}
const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  currency: 'PLN',
  role: 'owner' as const,
};
const t = DICTIONARIES.pl;
jest.mock('../src/screens/VisitActionLayout', () => ({
  VisitActionLayout: ({ children, action }: { children: ReactNode; action: ReactNode }) =>
    createElement(Fragment, null, children, action),
}));
jest.mock('../src/screens/ProductSalesSection', () => ({ ProductSalesSection: () => null }));
jest.mock('../src/screens/VisitVoucherSection', () => ({ VisitVoucherSection: () => null }));

const l = t.loyalty;
const w = loyaltyWords.pl;
const hasText = (text: string) => [...mounted].some((p) => p.children === text);
const apiClient = () => new BusinessApi('', { get: async () => null, set: async () => {} });
async function doublePress(label: string) {
  const tap = control(label).onPress!;
  await act(async () => {
    await Promise.all([tap(), tap()]);
  });
}

it('rebases a zero discount on a refreshed spend threshold after a conflict without overwriting a new 100% tier', async () => {
  const api = apiClient();
  const base = { id: 'a', name: 'Silver', threshold: 1001, discountPercent: 20 };
  const gold = { id: 'b', name: 'Gold', threshold: 2000, discountPercent: 100 };
  const initial: LoyaltyTiers = { basis: 'spend', periodDays: 365, tiers: [base] };
  const updated = { ...base, threshold: 1002 };
  const fresh = { ...initial, tiers: [updated, gold] };
  let finish!: (value: LoyaltyTiers) => void;
  const read = jest
    .spyOn(api, 'loyaltyTiers')
    .mockResolvedValueOnce(initial)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
  const write = jest
    .spyOn(api, 'saveLoyaltyTiers')
    .mockRejectedValueOnce(new ApiError(409, 'Conflict'))
    .mockResolvedValue({ ...fresh, tiers: [{ ...updated, discountPercent: 0 }, gold] });
  await act(async () =>
    root.render(
      createElement(TiersSection, {
        api,
        salon: { ...salon },
        t,
        locale: 'pl',
        open: true,
        onOpen: jest.fn(),
      }),
    ),
  );
  const label = (amount: number, discount: string) =>
    ['Silver', fill(l.tierFromSpend, { amount: loyaltyMoney(amount, 'PLN', 'pl') }), discount].join(
      ' · ',
    );
  await press(label(10.01, '−20%'));
  const field = fill(l.tierDiscount, { n: '1' });
  act(() => control(field).onChangeText!('101'));
  await press(l.tiersSave);
  expect(control(field).accessibilityHint).toBe(fill(l.tiersProblem.discount, { n: '1' }));
  expect(write).not.toHaveBeenCalled();
  act(() => control(field).onChangeText!('0'));
  await doublePress(l.tiersSave);
  expect(read).toHaveBeenCalledTimes(2);
  expect(hasText(l.conflict)).toBe(true);
  expect(control(l.tiersSave).disabled).toBe(true);
  await press(l.tiersSave);
  expect(write).toHaveBeenCalledTimes(1);
  await act(async () => finish(fresh));
  expect(control(field).value).toBe('0');
  await doublePress(l.tiersSave);
  expect(write).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenLastCalledWith(salon.orgId, {
    basis: 'spend',
    periodDays: 365,
    tiers: [
      { name: 'Silver', threshold: 1002, discountPercent: 0 },
      { name: 'Gold', threshold: 2000, discountPercent: 100 },
    ],
  });
  expect(control(label(10.02, '0%')).accessibilityRole).toBe('button');
  expect(StyleSheet.flatten(control(label(10.02, '0%')).style!({ pressed: false }))).toMatchObject({
    flexDirection: 'column',
    minHeight: 44,
  });
  expect(hasText(l.tiersSaved)).toBe(true);
});

it('blocks retry during refresh and merges the edited selection with the latest spending limits', async () => {
  const form: CashbackForm = {
    enabled: true,
    cashback: '5',
    months: '12',
    minBalance: '0',
    spendCap: '100',
    spendServices: true,
    spendProducts: true,
    spendServiceIds: [],
    spendProductIds: ['oil'],
  };
  const save = jest.fn<(values: CashbackForm) => Promise<void>>().mockResolvedValue(undefined);
  const props = {
    t,
    locale: 'pl' as const,
    form,
    services: [{ id: 'cut', name: 'Cut' }],
    products: null,
    startProducts: false,
    close: jest.fn(),
    busy: false,
    error: '',
    save,
  };
  const show = (extra: Partial<Parameters<typeof LoyaltySpendSheet>[0]>) =>
    act(async () => root.render(createElement(LoyaltySpendSheet, { ...props, ...extra })));
  await show({});
  await press('Cut');
  await press(w.save);
  expect(save).toHaveBeenCalledWith({ ...form, spendServiceIds: ['cut'] });
  await show({ error: t.offline.title, refreshNotice: createElement(Fragment) });
  expect(hasText(t.offline.title)).toBe(true);
  expect(control(t.retry).disabled).toBe(true);
  await press(t.retry);
  expect(save).toHaveBeenCalledTimes(1);
  const latest = { ...form, spendCap: '0', spendProductIds: [] };
  await show({ form: latest, error: l.conflict, products: [] });
  expect(control('Cut')['aria-checked']).toBe(true);
  await press(t.products.title + ' · 0');
  expect(hasText(t.products.empty)).toBe(true);
  expect(control(w.allow)).toMatchObject({ accessibilityRole: 'switch', 'aria-checked': true });
  await doublePress(t.retry);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith({ ...latest, spendServiceIds: ['cut'] });
});

function checkout() {
  const api = apiClient();
  const onPay = jest.fn();
  const visit = {
    id: 'v',
    status: 'completed',
    version: 1,
    service: { id: 's', name: 'Cut' },
    staff: { id: 'a', displayName: 'Ada' },
    time: '12:00',
    priceGrosze: 10000,
    tipGrosze: 0,
  } as AppointmentDetail;
  const show = (availableBonusGrosze: number) =>
    act(async () =>
      root.render(
        createElement(VisitCheckout, {
          api,
          salon,
          t,
          locale: 'pl',
          visit: { ...visit, availableBonusGrosze },
          timeZone: 'Europe/Warsaw',
          busy: false,
          onPay,
          onClose: jest.fn(),
        }),
      ),
    );
  const pay = () => [...mounted].find((p) => p.accessibilityLabel?.endsWith(t.checkout.settle))!;
  return { show, pay, onPay };
}
it('never spends the excess when the balance exceeds the bill by one grosz', async () => {
  const { show, pay, onPay } = checkout();
  await show(10001);
  await press(t.visit.paymentMethods.bonusy);
  await doublePress(pay().accessibilityLabel!);
  expect(onPay.mock.calls).toEqual([
    [{ dueGrosze: 10000, method: null, bonusGrosze: 10000, tipGrosze: 0 }],
  ]);
});
it('discards an old confirmation when the balance drops and requires payment of the last grosz', async () => {
  const { show, pay, onPay } = checkout();
  await show(10001);
  await press(t.visit.paymentMethods.bonusy);
  const old = pay();
  expect(old.disabled).toBeFalsy();
  await show(0);
  await act(async () => {
    await old.onPress!();
    await pay().onPress!();
  });
  expect(onPay).not.toHaveBeenCalled();
  await show(9999);
  expect(pay().disabled).toBe(true);
  const rest = [...mounted].find(
    (p) => p.accessibilityRole === 'radio' && p.accessibilityLabel === t.visit.paymentMethods.cash,
  )!;
  await act(async () => rest.onPress!());
  await doublePress(pay().accessibilityLabel!);
  expect(onPay.mock.calls).toEqual([
    [{ dueGrosze: 10000, method: 'cash', bonusGrosze: 9999, tipGrosze: 0 }],
  ]);
});

it('ignores a late tier save after leaving and saving again in the same salon', async () => {
  const api = apiClient();
  const initial: LoyaltyTiers = { basis: 'visits', periodDays: 365, tiers: [] };
  jest.spyOn(api, 'loyaltyTiers').mockResolvedValue(initial);
  let finish!: (value: LoyaltyTiers) => void;
  const write = jest
    .spyOn(api, 'saveLoyaltyTiers')
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue({ ...initial, periodDays: 90 });
  const props = {
    api,
    salon: { ...salon },
    t,
    locale: 'pl' as const,
    open: true,
    onOpen: jest.fn(),
  };
  const open = () => act(async () => root.render(createElement(TiersSection, props)));
  await open();
  act(() => control(l.tierPeriod).onChangeText!('30'));
  let first: void | Promise<void>;
  act(() => {
    first = control(l.tiersSave).onPress!();
  });
  expect(control(l.tiersSave).disabled).toBe(true);
  await act(async () => root.render(null));
  await open();
  act(() => control(l.tierPeriod).onChangeText!('90'));
  await press(l.tiersSave);
  expect(write).toHaveBeenCalledTimes(2);
  expect(control(l.tierPeriod).value).toBe('90');
  await act(async () => {
    finish({ ...initial, periodDays: 30 });
    await first;
  });
  expect(control(l.tierPeriod).value).toBe('90');
  await act(async () => root.render(null));
  await open();
  expect(control(l.tierPeriod).value).toBe('90');
});
