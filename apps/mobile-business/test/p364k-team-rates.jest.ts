import { afterEach, expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { commissionsCache } from '../src/screens/CommissionsSection';
import { TeamRates } from '../src/screens/TeamRates';
import { rateStepWords } from '../src/screens/rateStepWords';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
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
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  label?: string;
  value?: string;
  editable?: boolean;
  error?: string;
  busy?: boolean;
  style?: unknown;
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

const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  orgName: 'Salon',
  locationName: 'Center',
  city: 'Warsaw',
  currency: 'PLN',
} as const;
const anna = {
  staffId: 'a',
  displayName: 'Anna',
  active: true,
  commissionPercent: 35,
  productCommissionPercent: 15,
};
const services = t.team.services + ' %';
const products = t.team.products + ' %';
const save = t.reports.commissionSave;
const reports = '/v1/organizations/org/locations/loc/reports/';
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => commissionsCache.clear(salon));

function mount() {
  slots = [];
  const authed = jest.fn<(method: string, url: string, body?: unknown) => Promise<unknown>>();
  const api = { authed } as unknown as BusinessApi;
  const onSaved = jest.fn();
  function render() {
    cursor = 0;
    const result = controls(
      TeamRates({
        person: anna,
        team: [],
        salon,
        t,
        locale: 'pl',
        api,
        hasPlans: true,
        onSaved,
      }),
    );
    slots.length = cursor;
    return result;
  }
  const get = (name: string) =>
    render().find((c) => c.accessibilityLabel === name || c.label === name)!;
  return { render, get, authed, onSaved };
}

it('stacks both fields at 320px and 200% and saves two explicit zeros with no teammates', async () => {
  const { get, render, authed, onSaved } = mount();
  get(t.team.products + ' 15%').onPress!();
  expect(render().some((c) => c.children === rateStepWords.pl.others)).toBe(false);
  for (const label of [t.team.services, t.team.products]) {
    const field = render().find(
      (c) =>
        Array.isArray(c.style) &&
        Array.isArray(c.children) &&
        c.children.some(
          (child) => isValidElement<Control>(child) && child.props.children === label,
        ),
    );
    expect(field?.style).toContainEqual({ flexBasis: '100%' });
    get(label + ' %').onChangeText!('0');
  }
  expect(render().filter((c) => c.children === '0 zł')).toHaveLength(2);
  const change = { commissionPercent: 0, productCommissionPercent: 0 };
  const updated = { staff: [{ ...anna, ...change }] };
  authed.mockResolvedValueOnce(updated);
  get(save).onPress!();
  await settle();
  expect(authed.mock.calls).toEqual([['PATCH', reports + 'commissions/a', change]]);
  expect(onSaved).toHaveBeenCalledWith(updated);
});

it.each([
  [services, products],
  [products, services],
])('blocks the whole edit when %s contains an oversized pasted rate', async (invalid, valid) => {
  const { get, authed, onSaved } = mount();
  get(t.team.products + ' 15%').onPress!();
  const huge = '9'.repeat(310);
  get(valid).onChangeText!('0');
  get(invalid).onChangeText!(huge);
  get(save).onPress!();
  await settle();
  expect(get(invalid)).toMatchObject({ value: huge, error: t.reports.commissionInvalid });
  expect(get(valid).value).toBe('0');
  expect(get(valid).error).toBeUndefined();
  expect(authed).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
});

it('keeps the fixed draft when both the save and verification return an unknown rate plan', async () => {
  const { get, authed, onSaved } = mount();
  const change = { commissionPercent: 99.9 };
  const updated = { staff: [{ ...anna, ...change }] };
  const unknown = { staff: [{ ...anna, ...change, ratePlan: { type: 'hourly', amount: 5000 } }] };
  authed
    .mockResolvedValueOnce(unknown)
    .mockResolvedValueOnce(unknown)
    .mockResolvedValueOnce(updated);
  get(t.team.services + ' 35%').onPress!();
  get(services).onChangeText!('99,9');
  get(save).onPress!();
  await settle();
  expect(onSaved).not.toHaveBeenCalled();
  expect(get(services)).toMatchObject({ value: '99,9', editable: true });
  expect(get(services).error).toBeTruthy();
  get(save).onPress!();
  await settle();
  const patch = ['PATCH', reports + 'commissions/a', change];
  expect(authed.mock.calls).toEqual([patch, ['GET', reports + 'rate-steps'], patch]);
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith(updated);
  expect(get(save)).toBeUndefined();
});
