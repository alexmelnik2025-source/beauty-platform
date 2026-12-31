import { afterEach, expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import type { TeamRatesData } from '../src/rateStepsApi';
import { commissionsCache } from '../src/screens/CommissionsSection';
import { TeamRates } from '../src/screens/TeamRates';
import { rateStepWords } from '../src/screens/rateStepWords';
import { forPeople } from '../src/commissions';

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
  commissionPercent: 0,
  productCommissionPercent: 100,
};
const bea = { ...anna, staffId: 'b', displayName: 'Bea', commissionPercent: 25 };
const services = t.team.services + ' %';
const products = t.team.products + ' %';
const save = t.reports.commissionSave;
const reports = '/v1/organizations/org/locations/loc/reports/';
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => commissionsCache.clear(salon));

function mount(team: TeamRatesData['staff']) {
  slots = [];
  const authed = jest.fn<(method: string, url: string, body?: unknown) => Promise<TeamRatesData>>();
  const api = { authed } as unknown as BusinessApi;
  const onSaved = jest.fn();
  const onShared = jest.fn();
  function render() {
    cursor = 0;
    const result = controls(
      TeamRates({
        person: anna,
        team,
        salon,
        t,
        locale: 'pl',
        api,
        hasPlans: true,
        onSaved,
        onShared,
      }),
    );
    slots.length = cursor;
    return result;
  }
  const get = (name: string) =>
    render().find((c) => c.accessibilityLabel === name || c.label === name)!;
  return { render, get, authed, onSaved, onShared };
}

it('exposes both limits at double font size and offers no recipients for an empty team', () => {
  const { get, render } = mount([]);
  for (const name of [t.team.services + ' 0%', t.team.products + ' 100%']) {
    expect(get(name).accessibilityRole).toBe('button');
    expect(get(name).style).toContainEqual({ flexWrap: 'wrap' });
  }
  get(t.team.products + ' 100%').onPress!();
  expect(render().some((c) => c.accessibilityRole === 'checkbox')).toBe(false);
  expect(get(services).value).toBe('0');
  expect(get(products).value).toBe('100');
  expect(get(save)).toBeDefined();
});

it('keeps a zero product draft when verification returns no staff and retries only that field', async () => {
  const { get, authed, onSaved } = mount([]);
  const updated = { staff: [{ ...anna, productCommissionPercent: 0 }] };
  authed
    .mockRejectedValueOnce(new Error('lost response'))
    .mockResolvedValueOnce({ staff: [] })
    .mockResolvedValueOnce(updated);
  get(t.team.products + ' 100%').onPress!();
  get(products).onChangeText!('0');
  get(save).onPress!();
  await settle();
  expect(onSaved).not.toHaveBeenCalled();
  expect(get(products)).toMatchObject({ value: '0', editable: true, error: t.error.network });
  expect(get(services).error).toBeUndefined();
  get(save).onPress!();
  await settle();
  const patch = ['PATCH', reports + 'commissions/a', { productCommissionPercent: 0 }];
  expect(authed.mock.calls).toEqual([patch, ['GET', reports + 'rate-steps'], patch]);
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith(updated);
  expect(get(save)).toBeUndefined();
});

it('shares 100% once on a double tap and waits for both rates after a lost response', async () => {
  const { get, authed, onSaved, onShared } = mount([
    anna,
    bea,
    { ...bea, staffId: 'c', active: false },
  ]);
  let verify!: (result: TeamRatesData) => void;
  const pending = new Promise<TeamRatesData>((resolve) => {
    verify = resolve;
  });
  authed.mockRejectedValueOnce(new Error('lost response')).mockReturnValueOnce(pending);
  get(t.team.services + ' 0%').onPress!();
  get(services).onChangeText!('100');
  get(rateStepWords.pl.everyone).onPress!();
  const groupSave = forPeople(rateStepWords.pl.save, 2, 'pl');
  const press = get(groupSave).onPress!;
  press();
  press();
  await settle();
  expect(get(groupSave).busy).toBe(true);
  expect(get(services).editable).toBe(false);
  expect(onSaved).not.toHaveBeenCalled();
  expect(onShared).not.toHaveBeenCalled();
  const actual = { staff: [bea, anna].map((row) => ({ ...row, commissionPercent: 100 })) };
  verify(actual);
  await settle();
  expect(authed.mock.calls).toEqual([
    [
      'PATCH',
      reports + 'commissions',
      {
        rule: { commissionPercent: 100 },
        staff: [
          { staffId: 'a', before: { commissionPercent: 0 } },
          { staffId: 'b', before: { commissionPercent: 25 } },
        ],
      },
    ],
    ['GET', reports + 'rate-steps'],
  ]);
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledWith(actual);
  expect(onShared).toHaveBeenCalledTimes(1);
  expect(onShared).toHaveBeenCalledWith(2);
  expect(get(services)).toBeUndefined();
});
