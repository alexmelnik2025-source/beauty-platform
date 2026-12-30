import { Children, createElement, isValidElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi, SalonReport } from '../src/api';
import { forPeople } from '../src/commissions';
import { rateStepWords } from '../src/screens/rateStepWords';
import { pl as t } from '../src/locales/pl';
import { CommissionsSection, commissionsCache } from '../src/screens/CommissionsSection';
import { TeamRates } from '../src/screens/TeamRates';

vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ fontScale: 1 }),
}));

// Preserve the editor's state between presses without mounting native controls.
let slots: unknown[];
let cursor: number;
function state(initial: unknown) {
  const i = cursor++;
  if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
  return [
    slots[i],
    (next: unknown) => {
      slots[i] = typeof next === 'function' ? next(slots[i]) : next;
    },
  ];
}
vi.mock('react', async () => ({
  ...(await vi.importActual('react')),
  memo: (component: unknown) => component,
  useState: state,
  useRef: (current: unknown) => state({ current })[0],
  useCallback: (fn: unknown) => fn,
  useContext: () => null,
  useSyncExternalStore: () => null,
}));
vi.mock('../src/formDrafts', () => ({ useFormDraft: (_: string, value: unknown) => state(value) }));
vi.mock('../src/screens/HistoryScreen', async (original) => ({
  ...(await original<object>()),
  useScreenLifetime: () => ({ current: new AbortController() }),
}));

type Control = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  value?: string;
  error?: string;
  'aria-invalid'?: boolean;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child): Control[] => {
    if (!isValidElement<Control>(child)) return [];
    if (
      typeof child.type === 'function' &&
      [
        'TeamRates',
        'RateSheet',
        'CommissionsSection',
        'CommissionEditor',
        'CommissionField',
      ].includes(child.type.name.replace(/\d+$/, ''))
    )
      return controls((child.type as (props: Control) => ReactNode)(child.props));
    return [child.props, ...controls(child.props.children)];
  });
}

const anna = {
  staffId: 'a',
  displayName: 'Anna',
  active: true,
  commissionPercent: 40,
  productCommissionPercent: 10,
};
const other = { ...anna, staffId: 'b', displayName: 'Bea' };
const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  orgName: 'Salon',
  locationName: 'Center',
  city: 'Warsaw',
  currency: 'PLN',
} as const;
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function mount(report: boolean) {
  slots = [];
  commissionsCache.clear(salon);
  const onSaved = vi.fn();
  const authed = vi.fn();
  const setCommission = vi.fn();
  const props = {
    salon,
    t,
    locale: 'pl' as const,
    onSaved,
    api: { authed, setCommission } as unknown as BusinessApi,
  };
  const root = report
    ? createElement(CommissionsSection, {
        ...props,
        report: { scope: 'location', series: [] } as unknown as SalonReport,
        money: String,
      })
    : createElement(TeamRates, { ...props, person: anna, hasPlans: false, team: [anna, other] });
  function get(label: string) {
    cursor = 0;
    return controls(root).find((c) => c.label === label || c.accessibilityLabel === label)!;
  }
  return { get, authed, setCommission, onSaved };
}

it('keeps the team draft when neither the write nor the verification includes Anna', async () => {
  const { get, authed, setCommission, onSaved } = mount(false);
  setCommission.mockResolvedValue({ staff: [other] });
  authed.mockResolvedValue({ staff: [other] });
  get(t.team.products + ' 10%').onPress!();
  const field = t.team.products + ' %';
  get(field).onChangeText!('15');
  get(t.reports.commissionSave).onPress!();
  await settle();
  expect(onSaved).not.toHaveBeenCalled();
  expect(get(field).value).toBe('15');
  expect(get(field).error).toBeTruthy();
  expect(commissionsCache.peek(salon)).toBeUndefined();
});

it('does not confirm a group change when a selected specialist is missing', async () => {
  const { get, authed, onSaved } = mount(false);
  authed.mockResolvedValue({ staff: [anna] });
  get(t.team.products + ' 10%').onPress!();
  get(t.team.products + ' %').onChangeText!('15');
  get('Bea').onPress!();
  get(forPeople(rateStepWords.pl.save, 2, 'pl')).onPress!();
  await settle();
  expect(onSaved).not.toHaveBeenCalled();
  expect(get(t.team.products + ' %').value).toBe('15');
});

it.each([{ staff: [] }, { staff: [{ ...anna, productCommissionPercent: undefined }] }])(
  'preserves the report draft and verifies before retrying an incomplete save %#',
  async (response) => {
    const { get, authed, setCommission, onSaved } = mount(true);
    authed.mockResolvedValueOnce({ staff: [anna] });
    setCommission.mockResolvedValue(response);
    get(t.reports.commissionsSet).onPress!();
    await settle();
    const field = t.reports.commissionProducts + ' % — Anna';
    get(field).onChangeText!('15');
    get(t.reports.commissionSave).onPress!();
    await settle();
    expect(onSaved).not.toHaveBeenCalled();
    expect(get(field).value).toBe('15');
    expect(get(field)['aria-invalid']).toBe(true);
    authed.mockResolvedValueOnce({ staff: [{ ...anna, productCommissionPercent: 15 }] });
    get(t.reports.commissionSave).onPress!();
    await settle();
    expect(setCommission).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
  },
);
