import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, SalonReport } from '../src/api';
import { stepExample } from '../src/commissions';
import { formatPrice } from '../src/day';
import { fill } from '../src/i18n';
import { pl as t } from '../src/locales/pl';
import { CommissionsSection, commissionsCache } from '../src/screens/CommissionsSection';

type Control = {
  children?: ReactNode;
  label?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  testID?: string;
  style?: unknown;
  value?: string;
  'aria-invalid'?: boolean;
  onChangeText?: (text: string) => void;
  onPress?: () => void;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return props.children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: control,
  TextInput: control,
  Text: (props: Control) => {
    control(props);
    return null;
  },
}));
vi.mock('../src/ui', async (original) => ({ ...(await original<object>()), Button: control }));
vi.mock('../src/FormScrollView', () => ({
  FormCard: control,
  FormGroup: control,
  FormButton: control,
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  orgName: 'Org',
  locationName: 'Salon',
  city: 'Warsaw',
  currency: 'PLN',
} as const;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  commissionsCache.clear(salon);
  vi.unstubAllGlobals();
});

const money = (amount: number) => formatPrice(amount, 'PLN', 'pl');
const r = t.reports;
const anna = {
  staffId: 'a',
  displayName: 'Anna',
  active: true,
  commissionPercent: null,
  productCommissionPercent: 0,
};
function mount(legacy?: object) {
  const authed = vi.fn().mockResolvedValue({ staff: [anna] });
  const setCommission = vi.fn();
  const onSaved = vi.fn();
  act(() =>
    root.render(
      createElement(CommissionsSection, {
        report: (legacy
          ? { scope: 'own', ...legacy }
          : { scope: 'location', series: [] }) as unknown as SalonReport,
        salon: legacy ? { ...salon, role: 'staff' } : salon,
        api: { authed, setCommission } as unknown as BusinessApi,
        t,
        locale: 'pl',
        money,
        onSaved,
      }),
    ),
  );
  return { authed, setCommission, onSaved };
}
const find = (label: string) =>
  [...controls].find(
    (c) => c.label === label || c.accessibilityLabel === label || c.testID === label,
  );
const press = async (label: string) => {
  await act(async () => {
    find(label)!.onPress!();
  });
};
const service = r.commissionServices + ' % — Anna';
const refund = { id: 'a', displayName: 'Anna', commissionPercent: null, commissionGrosze: -51 };

it.each([
  {},
  { staff: [], tips: {} },
  { staff: [{ id: 'a', commissionPercent: null }], tips: { staff: [] } },
])('omits empty periods and specialists without a rate or payout (%j)', (data) => {
  mount(data);
  expect(find('report-legacy-payouts')).toBeUndefined();
});

it('keeps a refund without a single rate when the tips section is absent', () => {
  mount({ staff: [refund] });
  expect(find('report-payout')?.children).toBe(fill(r.payoutTotal, { amount: money(-51) }));
});

it('announces signed refunds and reversed tips, excluding unassigned rates', () => {
  mount({
    staff: [null, refund, { id: 'b', commissionPercent: null, commissionGrosze: null }],
    tips: { staff: [null, { id: 'b', tipsGrosze: 100 }, { id: 'a', tipsGrosze: -1 }] },
  });
  const detail = fill(r.commissionRow, { percent: '—', amount: money(-51) });
  const tips = fill(r.payoutRow, { tips: money(-1), total: money(-52) });
  expect(find(['Anna', detail, tips].join(', '))).toBeDefined();
  expect(find('report-payout')?.children).toBe(fill(r.payoutTotal, { amount: money(-52) }));
});

it('rounds two fractional brackets together to the nearest grosz', () => {
  const steps = [
    { fromGrosze: 0, percent: 10.1 },
    { fromGrosze: 1, percent: 39.9 },
    { fromGrosze: 2, percent: 80 },
  ];
  expect(stepExample({ steps, wholeMonth: false })).toEqual({ amount: 2, pay: 1 });
  expect(stepExample({ steps, wholeMonth: true })).toEqual({ amount: 2, pay: 2 });
});

it('retries an incomplete read and labels full-width fields at 320px and 200% text', async () => {
  const { authed } = mount();
  authed.mockResolvedValueOnce({});
  await press(r.commissionsSet);
  expect(find('commission-list')).toBeUndefined();
  await press(t.day.refresh);
  expect(find(service)?.value).toBe('');
  expect(find(r.commissionProducts + ' % — Anna')?.value).toBe('0');
  expect(find(service)?.style).toContainEqual({ width: '100%' });
  expect(find(r.commissionSave)?.a11yLabel).toBe(fill(r.commissionSaveFor, { name: 'Anna' }));
});

it('keeps a zero draft on stale acknowledgement and verifies before retrying', async () => {
  const { authed, setCommission, onSaved } = mount();
  await press(r.commissionsSet);
  act(() => find(service)!.onChangeText!('0'));
  setCommission.mockResolvedValueOnce({ staff: [anna] });
  const save = find(r.commissionSave)!.onPress!;
  await act(async () => {
    save();
    save();
  });
  expect(setCommission).toHaveBeenCalledTimes(1);
  expect(onSaved).not.toHaveBeenCalled();
  expect(find(service)).toMatchObject({ value: '0', 'aria-invalid': true });
  authed.mockResolvedValueOnce({ staff: [{ ...anna, commissionPercent: 0 }] });
  await press(r.commissionSave);
  expect(authed).toHaveBeenCalledTimes(2);
  expect(setCommission).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledTimes(1);
});

it('does not refresh or cache a late save after leaving the report', async () => {
  const { setCommission, onSaved } = mount();
  await press(r.commissionsSet);
  act(() => find(service)!.onChangeText!('25'));
  let finish!: () => void;
  setCommission.mockReturnValue(
    new Promise((resolve) => {
      finish = () => resolve({ staff: [{ ...anna, commissionPercent: 25 }] });
    }),
  );
  act(() => find(r.commissionSave)!.onPress!());
  act(() => root.render(null));
  await act(async () => finish());
  expect(onSaved).not.toHaveBeenCalled();
  expect(commissionsCache.peek(salon)).toBeUndefined();
});
