import { expect, it, jest } from '@jest/globals';
import { Children, isValidElement, type ReactNode } from 'react';
import { ApiError, type BusinessApi } from '../src/api';
import { forPeople } from '../src/commissions';
import { pl as t } from '../src/locales/pl';
import { readRates, saveRates, type TeamRatesData } from '../src/rateStepsApi';
import { TeamRates } from '../src/screens/TeamRates';
import { RateSteps, RateProgress } from '../src/screens/RateSteps';
import { rateStepWords } from '../src/screens/rateStepWords';
import { commissionsCache } from '../src/screens/CommissionsSection';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));

const salon = {
  orgId: 'org',
  locationId: 'loc',
  role: 'owner',
  orgName: 'Salon',
  locationName: 'Center',
  city: 'Warsaw',
  currency: 'PLN',
} as const;
const person = {
  staffId: 'a',
  displayName: 'Anna',
  active: true,
  commissionPercent: null,
  productCommissionPercent: 0,
};
const steps = [
  { fromGrosze: 0, percent: 0 },
  { fromGrosze: 1001, percent: 25.5 },
  { fromGrosze: 1002, percent: 100 },
];
const stepped = { ...person, commissionPercent: 0, ratePlan: { wholeMonth: true, steps } };
const w = rateStepWords.pl;

it.each([
  {},
  { staff: [] },
  { staff: [{ ...person, commissionPercent: 100.1 }] },
  { staff: [{ ...person, productCommissionPercent: undefined }] },
])('checks fixed-rate acknowledgements %j', async (data) => {
  const api = { setCommission: async () => data } as unknown as BusinessApi;
  await expect(saveRates(api, salon, 'a', { commissionPercent: 0 }, false)).rejects.toMatchObject({
    status: 502,
  });
});

it('checks legacy reads and allows retry with unset services and zero products', async () => {
  const commissions = jest
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce({ staff: [{ ...person, productCommissionPercent: 101 }] })
    .mockResolvedValueOnce({ staff: [person] });
  const api = {
    authed: async () => {
      throw new ApiError(404, 'legacy');
    },
    commissions,
  } as unknown as BusinessApi;
  await expect(readRates(api, salon)).rejects.toMatchObject({ status: 502 });
  await expect(readRates(api, salon)).resolves.toEqual({ staff: [person] });
});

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
  label?: string;
  value?: string;
  error?: string;
  editable?: boolean;
  containerStyle?: { flex: number };
  onChangeText?: (value: string) => void;
  onPress?: () => void;
  ref?: (node: null) => void;
  'aria-valuenow'?: number;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child): Control[] => {
    if (!isValidElement<Control>(child)) return [];
    if (
      child.type === RateSteps ||
      (typeof child.type === 'function' && child.type.name === 'RateSheet')
    )
      return controls((child.type as (props: Control) => ReactNode)(child.props));
    return [child.props, ...controls(child.props.children)];
  });
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
function editor(shared = false) {
  slots = [];
  const authed =
    jest.fn<(method: string, path: string, body?: unknown) => Promise<TeamRatesData>>();
  const api = { authed } as unknown as BusinessApi;
  const onSaved = jest.fn();
  const onShared = jest.fn();
  const other = { ...person, staffId: 'b', displayName: 'Ben' };
  function render() {
    cursor = 0;
    return controls(
      TeamRates({
        person: stepped,
        team: shared ? [stepped, other] : [],
        salon,
        t,
        locale: 'pl',
        api,
        hasPlans: true,
        onSaved,
        onShared,
      }),
    );
  }
  const get = (name: string) =>
    render().find((c) => c.accessibilityLabel === name || c.label === name)!;
  get(t.team.services + ' 0–100%').onPress!();
  if (shared) get('Ben').onPress!();
  const saveLabel = shared ? forPeople(w.save, 2, 'pl') : t.reports.commissionSave;
  const saveButton = () => get(saveLabel).onPress!;
  return { render, get, saveButton, authed, onSaved, onShared, other };
}

it('keeps adjacent grosz thresholds distinct and labels the current progress', () => {
  const tree = controls(
    RateProgress({
      person: { ...stepped, monthServicesGrosze: 1001 },
      locale: 'pl',
      currency: 'PLN',
    }),
  );
  expect(tree.find((c) => c.accessibilityLabel === w.revenue)?.['aria-valuenow']).toBe(99);
  expect(tree.some((c) => c.children === '25,5%')).toBe(true);
  expect(tree.some((c) => String(c.children).includes('0,01 zł'))).toBe(true);
});

it('validates ordered steps at 320px and 200% and retries the exact amount once', async () => {
  const { get, saveButton, authed, onSaved } = editor();
  const from = w.from + ' zł 2';
  const rate = t.team.services + ' % 2';
  expect(get(w.from + ' zł 1').editable).toBe(false);
  expect(get(from)).toMatchObject({ value: '10,01', containerStyle: { flex: 1 } });
  expect(get(w.remove + ' 2').onPress).toBeDefined();
  get(from).onChangeText!('10,02');
  saveButton()();
  expect(get(w.from + ' zł 3').error).toBe(w.invalid);
  get(from).onChangeText!('9,99');
  for (const value of ['', '100,1', '0']) {
    get(rate).onChangeText!(value);
    saveButton()();
    expect(get(rate).error).toBe(value === '0' ? w.higher : t.reports.commissionInvalid);
  }
  expect(authed).not.toHaveBeenCalled();
  get(rate).onChangeText!('25,5');
  const ratePlan = {
    wholeMonth: true,
    steps: steps.map((s, i) => (i === 1 ? { ...s, fromGrosze: 999 } : s)),
  };
  const saved = { staff: [{ ...stepped, ratePlan }] };
  authed
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ staff: [stepped] })
    .mockResolvedValueOnce(saved);
  const tap = saveButton();
  tap();
  tap();
  await settle();
  expect(authed.mock.calls.map(([method]) => method)).toEqual(['PATCH', 'GET']);
  expect(onSaved).not.toHaveBeenCalled();
  expect(get(from).value).toBe('9,99');
  saveButton()();
  await settle();
  expect(authed.mock.calls[2]?.[2]).toEqual({ ratePlan });
  expect(onSaved).toHaveBeenCalledWith(saved);
});

it.each([false, true])(
  'ignores a late response after leaving the sheet (shared %s)',
  async (shared) => {
    const { render, get, saveButton, authed, onSaved, onShared, other } = editor(shared);
    get(t.team.services + ' % 2').onChangeText!('30');
    const changed = {
      ...stepped,
      ratePlan: {
        wholeMonth: true,
        steps: steps.map((s, i) => (i === 1 ? { ...s, percent: 30 } : s)),
      },
    };
    const saved = {
      staff: shared ? [changed, { ...other, ratePlan: changed.ratePlan }] : [changed],
    };
    authed.mockResolvedValueOnce(saved);
    const cache = jest.spyOn(commissionsCache, 'set');
    try {
      const tap = saveButton();
      tap();
      tap();
      const detach = render().find((c) => typeof c.ref === 'function')!.ref!;
      detach(null);
      await settle();
      expect(authed).toHaveBeenCalledTimes(1);
      expect(onSaved).not.toHaveBeenCalled();
      expect(onShared).not.toHaveBeenCalled();
      expect(cache).not.toHaveBeenCalled();
    } finally {
      cache.mockRestore();
    }
  },
);
