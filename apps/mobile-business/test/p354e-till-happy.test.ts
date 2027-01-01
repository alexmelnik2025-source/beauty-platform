import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { TillCloseSection } from '../src/screens/TillCloseSection';
import { fill } from '../src/i18n';
import { formatPrice } from '../src/day';
import { currencySign } from '../src/money';
import { BusinessApi, type TillClose, type TillCheck } from '../src/api';
import { shortWeekday, type Rule } from '../src/happyHours';
import { pl } from '../src/locales/pl';
import {
  HappyHoursScreen,
  catalogServices,
  catalogStaff,
  promotionList,
} from '../src/screens/HappyHoursScreen';

type Control = {
  label?: string;
  accessibilityLabel?: string;

  children?: ReactNode;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  value?: string;
  error?: string;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  AppState: { addEventListener: () => ({ remove: vi.fn() }) },
  View: control,
  Text: control,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Disclosure: () => null,
  Card: control,
  Heading: control,
  Pressable: control,
  Button: control,
  ErrorText: control,
}));
vi.mock('../src/FormScrollView', () => ({
  FormScrollView: control,
  FormView: control,
  FormButton: control,
}));
vi.mock('../src/screens/DaySummaryScreen', () => ({ DayCloseButton: control }));
vi.mock('../src/formFields', () => ({ FormField: control }));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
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
  vi.unstubAllGlobals();
  for (const cache of [promotionList, catalogStaff, catalogServices]) cache.clear(salon);
});

const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  currency: 'PLN',
  role: 'owner' as const,
};
const h = pl.happyHours;
const monday = shortWeekday(1, 'pl');
function find(label: string) {
  const item = [...controls].find((c) => c.label === label || c.accessibilityLabel === label);
  expect(item, label).toBeDefined();
  return item!;
}
const visible = (text: string) => [...controls].some((c) => c.children === text);
async function press(label: string) {
  await act(async () => {
    find(label).onPress!();
  });
}
function type(label: string, value: string) {
  act(() => find(label).onChangeText!(value));
}
async function doubleTap(label: string) {
  const tap = find(label).onPress!;
  await act(async () => {
    await Promise.all([tap(), tap()]);
  });
}

const common = { salon, t: pl, locale: 'pl' as const };

it('corrects a reversed interval and keeps an overlapping offer added while editing', async () => {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'services').mockResolvedValue([]);
  vi.spyOn(api, 'staff').mockResolvedValue([]);
  const concurrent: Rule = {
    id: 'existing',
    kind: 'hours',
    lastMinuteHours: null,
    weekdays: [1, 2],
    start: '10:00',
    end: '12:00',
    discountPercent: 15,
    staffIds: [],
    serviceIds: [],
  };
  const added = {
    ...concurrent,
    id: 'new',
    weekdays: [1],
    start: '11:30',
    end: '13:00',
    discountPercent: 25,
  };
  const read = vi
    .spyOn(api, 'happyHours')
    .mockResolvedValueOnce({ rules: [] })
    .mockResolvedValue({ rules: [concurrent] });
  const write = vi.spyOn(api, 'saveHappyHours').mockResolvedValue({ rules: [concurrent, added] });
  await act(async () =>
    root.render(createElement(HappyHoursScreen, { ...common, api, onBack: vi.fn() })),
  );
  await press(h.add);
  await press(h.scheduled);
  await press(monday);
  type(h.start, '11:30');
  type(h.end, '11:25');
  type(h.percent, '25');
  await press(h.save);
  expect(find(h.end).error).toBe(h.problem.hours);
  expect(read).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
  type(h.end, '13:00');
  expect(find(h.end).error).toBeUndefined();
  await doubleTap(h.save);
  expect(read).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledExactlyOnceWith(
    'org',
    'loc',
    [
      expect.objectContaining({
        weekdays: [1, 2],
        start: '10:00',
        end: '12:00',
        discountPercent: 15,
      }),
      expect.objectContaining({ weekdays: [1], start: '11:30', end: '13:00', discountPercent: 25 }),
    ],
    ['existing'],
  );
  expect(visible(h.saved)).toBe(true);
  expect(visible('−15%')).toBe(true);
  expect(visible('−25%')).toBe(true);
});

it('recounts opposite discrepancies at the cash limit and clears both warnings after one write per side', async () => {
  const date = '2027-01-01';
  const limit = 100_000_000;
  const closedAt = date + 'T16:00:00Z';
  const report = (cash: number, version: string): TillClose => ({
    date,
    currency: 'PLN',
    movements: [],
    otherPayments: [],
    unclosedDay: null,
    visitsCashGrosze: limit,
    expectedCashGrosze: limit,
    vouchersCashGrosze: 0,
    cashInGrosze: 0,
    cashOutGrosze: 0,
    visitsVoucherGrosze: 0,
    visitsProductsGrosze: 0,
    close: {
      countedCashGrosze: cash,
      expectedCashGrosze: limit,
      differenceGrosze: cash - limit,
      note: null,
      nonCashChecked: false,
      closedByName: 'Anna',
      closedAt: version,
    },
  });
  const check = (cash: number, card: number): TillCheck => ({
    date,
    currency: 'PLN',
    thresholdGrosze: 0,
    cash: {
      expectedGrosze: limit,
      countedGrosze: cash,
      differenceGrosze: cash - limit,
      warning: cash !== limit,
    },
    card: { expectedGrosze: 0, countedGrosze: card, differenceGrosze: card, warning: card !== 0 },
    week: {
      countedDays: 1,
      warningDays: cash !== limit || card !== 0 ? 1 : 0,
      from: '2026-12-28',
      to: date,
      cashDifferenceGrosze: cash - limit,
      cardDifferenceGrosze: card,
    },
  });
  const saved = report(limit, date + 'T16:05:00Z');
  const api = {
    tillClose: vi.fn(async () => report(0, closedAt)),
    tillCheck: vi
      .fn(async () => check(limit, 0))
      .mockResolvedValueOnce(check(0, limit))
      .mockResolvedValueOnce(check(0, limit)),
    setTillCheckCard: vi.fn(async () => check(0, 0)),
    authed: vi.fn(async () => saved),
  };
  const onSaved = vi.fn();
  await act(async () =>
    root.render(
      createElement(TillCloseSection, {
        ...common,
        api: api as unknown as BusinessApi,
        date,
        timeZone: 'Europe/Warsaw',
        reloads: 0,
        onSaved,
      }),
    ),
  );
  const large = formatPrice(limit, 'PLN', 'pl');
  const zero = formatPrice(0, 'PLN', 'pl');
  const cashWarning = fill(pl.tillCheck.cashWarning, { sum: '−' + large, limit: zero });
  const cardWarning = fill(pl.tillCheck.cardWarning, { sum: '+' + large, limit: zero });
  expect(visible(fill(pl.day.tillMissing, { sum: large }))).toBe(true);
  expect(visible(cashWarning)).toBe(true);
  expect(visible(cardWarning)).toBe(true);
  await press(pl.day.tillRecount);
  const currency = currencySign('PLN');
  const cash = fill(pl.day.tillCounted, { currency });
  const card = `${pl.tillCheck.card} (${currency})`;
  expect(find(cash).value).toBe('0');
  expect(find(card).value).toBe('1000000');
  type(card, '0');
  type(cash, '1 000 000,01');
  await press(pl.day.tillSave);
  expect(find(cash).error).toBe(pl.day.tillInvalid);
  expect(api.setTillCheckCard).not.toHaveBeenCalled();
  expect(api.authed).not.toHaveBeenCalled();
  type(cash, '1 000 000,00');
  await doubleTap(pl.day.tillSave);
  expect(api.setTillCheckCard).toHaveBeenCalledExactlyOnceWith('org', 'loc', date, 0);
  expect(api.authed).toHaveBeenCalledExactlyOnceWith(
    'PUT',
    expect.stringContaining('/reports/till-close'),
    expect.objectContaining({ date, countedCashGrosze: limit, expectedClosedAt: closedAt }),
  );
  expect(onSaved).toHaveBeenCalledExactlyOnceWith(saved);
  expect(visible(pl.day.tillMatches)).toBe(true);
  expect(visible(fill(pl.tillCheck.cardLine, { counted: zero, expected: zero }))).toBe(true);
  expect(visible(cashWarning)).toBe(false);
  expect(visible(cardWarning)).toBe(false);
  expect(visible(pl.tillCheck.hint)).toBe(false);
});
