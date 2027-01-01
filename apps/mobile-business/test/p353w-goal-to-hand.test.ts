import { MonthlyGoalSection } from '../src/screens/MonthlyGoalSection';
import { analysisAmount, GOAL_MAX, GOAL_MIN } from '../src/analysis';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type MyAnalysis, type VisitReservations } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { ToHandSection, invalidateVisitReservations } from '../src/screens/ToHandSection';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { formatPrice } from '../src/day';

type Control = {
  accessibilityLabel?: string;
  disabled?: boolean;
  error?: string;
  label?: string;
  role?: string;
  onChangeText?: (value: string) => void;
  a11yLabel?: string;
  children?: ReactNode;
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
  return null;
}
vi.mock('../src/formFields', () => ({ FormField: control }));
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  View: ({ children }: Control) => children,
  Text: control,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Button: control,
  Pressable: control,
  ErrorText: control,
}));
vi.mock('../src/screens/OrderSheet', () => ({ OrderPhoto: () => null }));
vi.mock('../src/screens/ProductSalesSection', () => ({ invalidateSaleStock: vi.fn() }));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
let salon: SalonChoice;
let api: BusinessApi;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot({
    nodeType: 11,
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
  salon = {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'a',
    locationName: 'A',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner',
  };
  api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
});
afterEach(() => {
  act(() => root.unmount());
  invalidateVisitReservations(salon);
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.ru;
const button = (label: string) => [...controls].find((c) => c.a11yLabel === label);
const row: VisitReservations['reservations'][number] = {
  productId: 'gel',
  productActive: true,
  unitPriceGrosze: 500,
  photoId: null,
  createdAt: '2026-12-29T08:00:00Z',
  saleId: null,
  id: 'r',
  status: 'reserved',
  name: 'Gel',
  quantity: 1,
  totalGrosze: 500,
};
const give = fill(t.products.toHandGiveFor, { name: row.name });
const period = {
  from: '2026-12-01',
  to: '2026-12-31',
  totalGrosze: 0,
  servicesGrosze: 0,
  tipsGrosze: 0,
  productsGrosze: 0,
};
const words = t.analysis.goal;
const amount = (n: number) => analysisAmount(n, salon.currency, 'ru');
const labels = () => [...controls].map((c) => c.accessibilityLabel);
const texts = () => [...controls].map((c) => c.children);

async function renderGoal(target: number | null, earned = 0, own = true) {
  const data: MyAnalysis = {
    today: period.to,
    currency: salon.currency,
    staffName: 'Anna',
    own,
    goal: { amountGrosze: target, version: 3 },
    current: { ...period, totalGrosze: earned, servicesGrosze: earned },
    previous: period,
    previousToDate: period,
    returning: [],
  };
  const save = vi.fn();
  await act(async () =>
    root.render(
      createElement(MonthlyGoalSection, {
        data,
        t,
        locale: 'ru',
        save,
        reload: vi.fn(),
        onChange: vi.fn(),
      }),
    ),
  );
  return save;
}

it('flags a zero target from the server only for the owner', async () => {
  await renderGoal(0);
  expect(texts()).toContain(t.error.generic);
  expect(button(words.set)).toBeUndefined();
  await renderGoal(0, 0, false);
  expect(controls.size).toBe(0);
});

it('rejects zero in the editor without saving or clearing the goal', async () => {
  const save = await renderGoal(GOAL_MAX);
  await act(async () => [...controls].find((c) => c.accessibilityLabel === words.edit)!.onPress!());
  const field = () => [...controls].find((c) => c.accessibilityLabel === words.title)!;
  await act(async () => field().onChangeText!('0,00'));
  await act(async () => [...controls].find((c) => c.label === words.save)!.onPress!());
  expect(save).not.toHaveBeenCalled();
  expect(field().error).toBe(fill(words.invalid, { min: amount(GOAL_MIN), max: amount(GOAL_MAX) }));
});

it.each([0, GOAL_MAX - 1])('shows the exact remaining amount at %i grosze', async (earned) => {
  await renderGoal(GOAL_MAX, earned);
  expect(texts()).toContain(
    fill(words.left, { amount: amount(GOAL_MAX), left: amount(GOAL_MAX - earned) }),
  );
});

it('reports the target, not the higher earnings, once the goal is exceeded', async () => {
  await renderGoal(GOAL_MAX, GOAL_MAX + 1);
  expect(texts()).toContain(fill(words.done, { amount: amount(GOAL_MAX) }));
});

async function renderVisit(response: VisitReservations, checkout = false) {
  vi.spyOn(api, 'visitReservations').mockResolvedValue(response);
  await act(async () =>
    root.render(
      createElement(ToHandSection, {
        api,
        salon,
        t,
        locale: 'ru',
        appointmentId: 'visit',
        timeZone: 'Europe/Warsaw',
        visit: {
          date: period.to,
          time: '10:00',
          customer: null,
          staff: { id: 's', displayName: 'Sam' },
        },
        canChange: true,
        completed: true,
        onHanded: vi.fn(),
        checkout: checkout ? { disabled: false, onBusy: vi.fn() } : undefined,
      }),
    ),
  );
}

const price = (n: number) => formatPrice(n, 'PLN', 'ru');
const total = (n: number) => fill(t.products.toHandTotal, { amount: price(n) });
it.each([false, true])('blocks only the item missing its price (checkout %s)', async (checkout) => {
  const missing = { ...row, totalGrosze: null } as unknown as typeof row;
  const valid = {
    ...row,
    id: 'b',
    name: 'Wax',
    totalGrosze: 999_999_999,
    unitPriceGrosze: 999_999_999,
  };
  await renderVisit({ reservations: [missing, valid], toHandGrosze: valid.totalGrosze }, checkout);
  expect(button(give)?.disabled).toBe(true);
  expect(button(fill(t.products.toHandGiveFor, { name: valid.name }))?.disabled).toBe(false);
  expect([...controls].find((c) => c.role === 'alert')?.accessibilityLabel).toContain(row.name);
  if (checkout) expect(texts()).toContain(price(valid.totalGrosze));
  else {
    expect(labels()).toContain(price(valid.totalGrosze));
    expect(labels()).not.toContain(total(valid.totalGrosze));
    expect(button(fill(t.products.toHandCancelFor, { name: row.name }))).toBeDefined();
  }
});

it('keeps a free product available without a payment total', async () => {
  await renderVisit({
    reservations: [{ ...row, unitPriceGrosze: 0, totalGrosze: 0 }],
    toHandGrosze: 0,
  });
  expect(labels()).toContain(price(0));
  expect(labels()).not.toContain(total(0));
  expect(button(give)?.disabled).toBe(false);
});

it('includes only the outstanding amount when other products were handed over', async () => {
  const given = {
    ...row,
    id: 'given',
    status: 'handed' as const,
    name: 'Wax',
    totalGrosze: 999_999_999,
    unitPriceGrosze: 999_999_999,
  };
  await renderVisit({ reservations: [given, row], toHandGrosze: row.totalGrosze });
  expect(labels()).toContain(total(row.totalGrosze));
  expect(texts()).toContain(t.products.toHandHanded);
  expect(button(fill(t.products.toHandGiveFor, { name: given.name }))).toBeUndefined();
});
