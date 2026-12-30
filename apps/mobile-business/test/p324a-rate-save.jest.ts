import { expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import type { BusinessApi } from '../src/api';
import { pl as t } from '../src/locales/pl';
import type { TeamRatesData } from '../src/rateStepsApi';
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
  choose?: (whole: boolean) => void;
  whole?: boolean;
  children?: ReactNode;
  accessibilityLabel?: string;
  label?: string;
  onPress?: () => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child): Control[] => {
    if (!isValidElement<Control>(child)) return [];
    if (typeof child.type === 'function' && child.type.name === 'RateSheet')
      return controls((child.type as (props: Control) => ReactNode)(child.props));
    return [child.props, ...controls(child.props.children)];
  });
}

it('sends one PATCH for two taps, re-reads a partial response and allows retry', async () => {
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
  const steps = [
    { fromGrosze: 0, percent: 0 },
    { fromGrosze: 10000, percent: 100 },
  ];
  const person = {
    staffId: 'a',
    displayName: 'Anna',
    active: true,
    commissionPercent: 0,
    productCommissionPercent: 0,
    ratePlan: { wholeMonth: true, steps },
  };
  const saved = { staff: [{ ...person, ratePlan: { wholeMonth: false, steps } }] };
  const authed = jest
    .fn<(method: string, url: string) => Promise<TeamRatesData>>()
    .mockResolvedValueOnce({ staff: [] })
    .mockResolvedValueOnce({ staff: [person] })
    .mockResolvedValueOnce(saved);
  const api = { authed } as unknown as BusinessApi;
  const onSaved = jest.fn();
  function render() {
    cursor = 0;
    return controls(TeamRates({ person, salon, t, locale: 'pl', api, hasPlans: true, onSaved }));
  }
  render().find((c) => c.accessibilityLabel === t.team.services + ' 0–100%')!.onPress!();
  render().find((c) => c.choose)!.choose!(false);
  const save = () => render().find((c) => c.label === t.reports.commissionSave)!.onPress!;
  const press = save();
  press();
  press();
  await new Promise((resolve) => setImmediate(resolve));
  expect(authed.mock.calls.map(([method]) => method)).toEqual(['PATCH', 'GET']);
  expect(onSaved).not.toHaveBeenCalled();
  expect(render().find((c) => c.choose)?.whole).toBe(false);
  save()();
  await new Promise((resolve) => setImmediate(resolve));
  expect(authed.mock.calls.map(([method]) => method)).toEqual(['PATCH', 'GET', 'PATCH']);
  expect(onSaved).toHaveBeenCalledWith(saved);
});
