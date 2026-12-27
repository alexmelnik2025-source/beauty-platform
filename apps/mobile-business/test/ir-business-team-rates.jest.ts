import { afterEach, expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import type { TeamRatesData } from '../src/rateStepsApi';
import { commissionsCache } from '../src/screens/CommissionsSection';
import { TeamRates } from '../src/screens/TeamRates';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ fontScale: 1 }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));

// Keep state and refs across manual renders of TeamRates and its edit sheet.
let slots: unknown[];
let cursor: number;
function mockState(initial: unknown) {
  const index = cursor++;
  if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
  return [
    slots[index],
    (next: unknown) => {
      slots[index] = typeof next === 'function' ? next(slots[index]) : next;
    },
  ];
}
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  useState: (initial: unknown) => mockState(initial),
  useRef: (current: unknown) => mockState({ current })[0],
}));

type Control = {
  rows?: { from: string; percent: string }[];
  choose?: (whole: boolean) => void;
  whole?: boolean;
  children?: ReactNode;
  accessibilityLabel?: string;
  label?: string;
  value?: string;
  error?: string;
  editable?: boolean;
  busy?: boolean;
  onPress?: () => void;
  onChangeText?: (value: string) => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child): Control[] => {
    if (!isValidElement<Control>(child)) return [];
    if (typeof child.type === 'function' && child.type.name === 'RateSheet')
      return controls((child.type as (props: Control) => ReactNode)(child.props));
    return [child.props, ...controls(child.props.children)];
  });
}

const anna = {
  staffId: 'a',
  displayName: 'Anna',
  active: true,
  commissionPercent: 40.5,
  productCommissionPercent: 10,
};
const services = t.team.services + ' %';
const products = t.team.products + ' %';
const save = t.reports.commissionSave;
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function mount(person: TeamRatesData['staff'][number] = anna) {
  slots = [];
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner',
    orgName: 'Salon',
    locationName: 'Center',
    city: 'Warsaw',
    currency: 'PLN',
  } as const;
  const setCommission = jest.fn<BusinessApi['setCommission']>();
  const authed = jest.fn<(method: string, url: string) => Promise<TeamRatesData>>();
  const api = { setCommission, authed } as unknown as BusinessApi;
  const onSaved = jest.fn<(data: TeamRatesData) => void>();
  function render() {
    cursor = 0;
    const result = controls(
      TeamRates({ person, salon, t, locale: 'pl', api, hasPlans: false, onSaved }),
    );
    slots.length = cursor;
    return result;
  }
  const get = (name: string) =>
    render().find((c) => c.accessibilityLabel === name || c.label === name)!;
  return { get, render, salon, setCommission, authed, onSaved };
}

function editProduct(value: string) {
  const screen = mount();
  screen.get(t.team.products + ' 10%').onPress!();
  screen.get(products).onChangeText!(value);
  return screen;
}

afterEach(() => {
  jest.useRealTimers();
});

it('lists localized service and product rates and opens the selected service field', () => {
  const { get } = mount();
  expect(get(t.team.products + ' 10%').onPress).toBeDefined();
  get(t.team.services + ' 40,5%').onPress!();
  expect(get(services).value).toBe('40,5');
  expect(get(products)).toBeUndefined();
});

it('distinguishes an unset service rate from a zero product rate', () => {
  const { get } = mount({ ...anna, commissionPercent: null, productCommissionPercent: 0 });
  expect(get(t.team.products + ' 0%')).toBeDefined();
  get(t.team.services + ' —').onPress!();
  expect(get(services).value).toBe('');
});

it.each([
  [services, '-0,1', products],
  [products, '100,1', services],
])('shows the range error only at %s for %s and clears it on edit', (field, value, other) => {
  const { get, setCommission, authed, onSaved } = mount();
  get(t.team.products + ' 10%').onPress!();
  get(field).onChangeText!(value);
  get(save).onPress!();
  expect(get(field).error).toBe(t.reports.commissionInvalid);
  expect(get(other).error).toBeUndefined();
  expect(setCommission).not.toHaveBeenCalled();
  expect(authed).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
  get(field).onChangeText!('20');
  expect(get(field).error).toBeUndefined();
});

it('saves both inclusive limits and closes the sheet with the returned rates', async () => {
  const { get, setCommission, authed, onSaved, salon } = editProduct('0');
  get(services).onChangeText!('100');
  const updated = { staff: [{ ...anna, commissionPercent: 100, productCommissionPercent: 0 }] };
  setCommission.mockResolvedValueOnce(updated);
  get(save).onPress!();
  await settle();
  expect(setCommission).toHaveBeenCalledWith('org', 'loc', 'a', {
    commissionPercent: 100,
    productCommissionPercent: 0,
  });
  expect(authed).not.toHaveBeenCalled();
  expect(onSaved).toHaveBeenCalledWith(updated);
  expect(commissionsCache.peek(salon)).toEqual(updated);
  expect(get(save)).toBeUndefined();
});

it('rereads after a lost response and uses server values even when they differ from the draft', async () => {
  const { get, setCommission, authed, onSaved, salon } = editProduct('12,5');
  commissionsCache.set(salon, { staff: [anna] });
  const actual = { staff: [{ ...anna, productCommissionPercent: 15 }] };
  setCommission.mockRejectedValueOnce(new Error('Connection lost'));
  authed.mockResolvedValueOnce(actual);
  get(save).onPress!();
  await settle();
  expect(setCommission).toHaveBeenCalledTimes(1);
  expect(setCommission).toHaveBeenCalledWith('org', 'loc', 'a', { productCommissionPercent: 12.5 });
  expect(authed).toHaveBeenCalledTimes(1);
  expect(authed).toHaveBeenCalledWith(
    'GET',
    '/v1/organizations/org/locations/loc/reports/rate-steps',
  );
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith(actual);
  expect(commissionsCache.peek(salon)).toEqual(actual);
  expect(get(save)).toBeUndefined();
});

it('unlocks the draft for retry if both saving and rereading time out', async () => {
  jest.useFakeTimers();
  const { get, setCommission, authed, onSaved, salon } = editProduct('20');
  commissionsCache.set(salon, { staff: [anna] });
  const pending = new Promise<TeamRatesData>(() => {});
  setCommission.mockReturnValueOnce(pending);
  authed.mockReturnValueOnce(pending);
  get(save).onPress!();
  await jest.advanceTimersByTimeAsync(29_999);
  expect(authed).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(authed).toHaveBeenCalledTimes(1);
  expect(commissionsCache.peek(salon)).toBeUndefined();
  expect(get(save).busy).toBe(true);
  await jest.advanceTimersByTimeAsync(30_000);
  expect(onSaved).not.toHaveBeenCalled();
  expect(get(products)).toMatchObject({ error: t.error.network, editable: true, value: '20' });
  expect(get(save).busy).toBe(false);
  const updated = { staff: [{ ...anna, productCommissionPercent: 20 }] };
  setCommission.mockResolvedValueOnce(updated);
  get(save).onPress!();
  await jest.advanceTimersByTimeAsync(0);
  expect(setCommission).toHaveBeenCalledTimes(2);
  expect(onSaved).toHaveBeenCalledWith(updated);
});

it('ignores a second tap before the busy state renders', async () => {
  const { get, setCommission, onSaved } = editProduct('20');
  setCommission.mockResolvedValueOnce({ staff: [{ ...anna, productCommissionPercent: 20 }] });
  const press = get(save).onPress!;
  press();
  press();
  expect(get(save).busy).toBe(true);
  expect(get(products).editable).toBe(false);
  await settle();
  expect(setCommission).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(get(save)).toBeUndefined();
});

it.each(['45.5', '45,5'])(
  'keeps %s editable when the lost write left the old service rate',
  async (value) => {
    const { get, setCommission, authed, onSaved } = mount();
    get(t.team.services + ' 40,5%').onPress!();
    get(services).onChangeText!(value);
    setCommission.mockRejectedValueOnce(new Error('offline'));
    authed.mockResolvedValueOnce({ staff: [{ ...anna, productCommissionPercent: 20 }] });
    get(save).onPress!();
    await settle();
    expect(onSaved).not.toHaveBeenCalled();
    expect(get(services)).toMatchObject({ value, editable: true, error: t.error.network });
    const updated = { staff: [{ ...anna, commissionPercent: 45.5, productCommissionPercent: 20 }] };
    setCommission.mockResolvedValueOnce(updated);
    get(save).onPress!();
    await settle();
    expect(setCommission).toHaveBeenLastCalledWith('org', 'loc', 'a', { commissionPercent: 45.5 });
    expect(onSaved).toHaveBeenCalledWith(updated);
  },
);

it('keeps the ten-step calculation draft only if the server still has the old plan', async () => {
  const steps = Array.from({ length: 10 }, (_, i) => ({
    fromGrosze: i * 100000,
    percent: 40.5 + i,
  }));
  const person = { ...anna, ratePlan: { wholeMonth: true, steps } };
  const { get, render, authed, onSaved } = mount(person);
  get(t.team.services + ' 40,5–49,5%').onPress!();
  const editor = () => render().find((c) => c.rows);
  editor()!.choose!(false);
  authed
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ staff: [structuredClone(person)] });
  get(save).onPress!();
  await settle();
  expect(editor()?.whole).toBe(false);
  expect(editor()?.rows).toHaveLength(10);
  expect(onSaved).not.toHaveBeenCalled();
  const actual = { staff: [{ ...person, ratePlan: { wholeMonth: false, steps } }] };
  authed.mockRejectedValueOnce(new Error('lost response')).mockResolvedValueOnce(actual);
  get(save).onPress!();
  await settle();
  expect(onSaved).toHaveBeenCalledWith(actual);
  expect(editor()).toBeUndefined();
});

it.each([
  [products, services],
  [services, products],
])('keeps the validation error on %s when editing %s', (field, other) => {
  const { get } = mount();
  get(t.team.products + ' 10%').onPress!();
  get(field).onChangeText!('101');
  get(save).onPress!();
  expect(get(field).error).toBe(t.reports.commissionInvalid);
  get(other).onChangeText!('20');
  expect(get(field).error).toBe(t.reports.commissionInvalid);
  get(field).onChangeText!('30');
  expect(get(field).error).toBeUndefined();
});
