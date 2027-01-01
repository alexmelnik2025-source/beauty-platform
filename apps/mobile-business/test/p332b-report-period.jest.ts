import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { BusinessApi, type Location } from '../src/api';
import { todayIn } from '../src/day';
import { DICTIONARIES } from '../src/i18n';
import { ReportPeriodSheet } from '../src/screens/ReportPeriodSheet';
import { reportPeriodWords } from '../src/screens/reportPeriodWords';

type Control = {
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  testID?: string;
  role?: string;
  onPress?: () => void | Promise<void>;
  children?: ReactNode;
};
const mounted = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return ['string', 'number'].includes(typeof props.children) ? null : props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 1 }),
  Modal: MockControl,
  View: MockControl,
  ScrollView: MockControl,
  Text: MockControl,
  Pressable: MockControl,
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {}, innerWidth: 320, innerHeight: 640 },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const find = (match: (c: Control) => boolean) => [...mounted].find(match);
const labelled = (label: string) => find((c) => !!c.onPress && c.accessibilityLabel === label);
const arrow = (label: string) =>
  find((c) => !!c.onPress && !!c.accessibilityLabel?.startsWith(label + ': '));
const day = (date: string) => find((c) => c.testID === 'pick-' + date);
const press = (control?: Control) => act(async () => control!.onPress!());
const alert = () => find((c) => c.role === 'alert')?.children;

function open(
  sheet: 'from' | 'to' | 'year',
  {
    locale = 'pl',
    today = '2027-01-01',
    range = { from: '2026-12-01', to: '2026-12-31' },
    timeZone = 'Europe/Warsaw',
  }: {
    locale?: 'pl' | 'en' | 'uk' | 'ru';
    today?: string;
    range?: { from: string; to: string };
    timeZone?: string;
  } = {},
) {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const location = jest
    .spyOn(api, 'location')
    .mockResolvedValue({ createdAt: '2024-12-31T23:30:00Z' } as Location);
  const onRange = jest.fn();
  const onPreset = jest.fn();
  const show = () =>
    act(async () =>
      root.render(
        createElement(ReportPeriodSheet, {
          api,
          salon: {
            orgId: 'org',
            orgName: 'Org',
            locationId: 'loc',
            locationName: 'Salon',
            city: 'Warsaw',
            currency: 'PLN',
            role: 'owner',
          },
          timeZone,
          today,
          locale,
          t: DICTIONARIES[locale],
          open: sheet,
          range,
          period: 'custom',
          onRange,
          onPreset,
          onClose: jest.fn(),
        }),
      ),
    );
  return { location, onRange, onPreset, show };
}

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  '%s picks the first and the last day and shows the report once',
  async (locale) => {
    const t = DICTIONARIES[locale];
    const { show, onRange } = open('from', { locale });
    await show();
    await press(day('2026-12-07'));
    expect(labelled(`${t.schedule.to}: ${reportPeriodWords[locale].choose}`)).toMatchObject({
      accessibilityState: { selected: true },
    });
    expect(labelled(t.reports.showReport)).toBeUndefined();
    await press(arrow(t.day.nextMonth));
    await press(day('2027-01-05'));
    expect(day('2027-01-01')).toMatchObject({ accessibilityState: { selected: true } });
    expect(day('2027-01-06')).toMatchObject({ accessibilityState: { selected: false } });
    await press(labelled(t.reports.showReport));
    expect(onRange.mock.calls).toEqual([[{ from: '2026-12-07', to: '2027-01-05' }]]);
  },
);

it('moves only the last day when «Do» was tapped', async () => {
  const t = DICTIONARIES.pl;
  const { show, onRange } = open('to');
  await show();
  await press(day('2026-12-20'));
  await press(labelled(t.reports.showReport));
  expect(onRange.mock.calls).toEqual([[{ from: '2026-12-01', to: '2026-12-20' }]]);
});

it('goes to any month of any year through the month name', async () => {
  const t = DICTIONARIES.ru;
  const { show } = open('from', { locale: 'ru' });
  await show();
  await press(labelled('Декабрь 2026'));
  expect(day('2026-12-07')).toBeUndefined();
  expect(labelled('Декабрь 2026')).toMatchObject({ accessibilityState: { selected: true } });
  await press(labelled(reportPeriodWords.ru.previousYear));
  await press(labelled('Февраль 2025'));
  expect(day('2025-02-28')).toBeDefined();
  expect(day('2025-02-29')).toBeUndefined();
  await press(arrow(t.day.previousMonth));
  expect(day('2025-01-31')).toBeDefined();
});

it.each([
  ['Europe/Warsaw', '2028-12-31T23:00:00Z'],
  ['America/New_York', '2029-01-01T05:00:00Z'],
])('allows a whole leap year and not one day more in %s', async (timeZone, midnight) => {
  const t = DICTIONARIES.en;
  const before = todayIn(timeZone, new Date(Date.parse(midnight) - 1));
  const after = todayIn(timeZone, new Date(midnight));
  expect([before, after]).toEqual(['2028-12-31', '2029-01-01']);
  const { show, onRange } = open('to', {
    locale: 'en',
    timeZone,
    today: before,
    range: { from: '2028-01-01', to: before },
  });
  await show();
  await press(arrow(t.day.nextMonth));
  await press(day(after));
  expect(alert()).toBe(t.reports.badRange);
  expect(labelled(t.reports.showReport)).toBeUndefined();
  await press(labelled(`${t.schedule.to}: 1 January 2029`));
  await press(arrow(t.day.previousMonth));
  await press(day(before));
  expect(alert()).toBeUndefined();
  await press(labelled(t.reports.showReport));
  expect(onRange.mock.calls).toEqual([[{ from: '2028-01-01', to: '2028-12-31' }]]);
});

it('offers this year up to today and the whole earlier years of the salon', async () => {
  const w = reportPeriodWords.ru;
  const { show, onRange, onPreset } = open('year', {
    locale: 'ru',
    range: { from: '2026-01-01', to: '2026-12-31' },
  });
  await show();
  const years = [...mounted].filter(
    (c) => c.onPress && /^\d{4}, /.test(c.accessibilityLabel ?? ''),
  );
  // The salon was added on 1 January 2025 at 00:30 in Warsaw.
  expect(years.map((c) => c.accessibilityLabel).sort()).toEqual([
    `2025, ${w.wholeYear}`,
    `2026, ${w.wholeYear}`,
    `2027, ${w.currentYear}`,
  ]);
  expect(years.filter((c) => c.accessibilityState?.selected)).toHaveLength(1);
  expect(labelled(`2026, ${w.wholeYear}`)?.accessibilityState?.selected).toBe(true);
  await press(labelled(`2027, ${w.currentYear}`));
  await press(labelled(`2025, ${w.wholeYear}`));
  // This year keeps growing with every new day, so it is not fixed to two dates.
  expect(onPreset.mock.calls).toEqual([['year']]);
  expect(onRange.mock.calls).toEqual([[{ from: '2025-01-01', to: '2025-12-31' }]]);
});

it('opens the years from the calendar; keeps this year and a retry when they fail to load', async () => {
  const t = DICTIONARIES.pl;
  const w = reportPeriodWords.pl;
  const { show, location, onPreset } = open('from');
  location.mockRejectedValueOnce(new Error('offline'));
  await show();
  await press(labelled(t.reports.lastMonth));
  await press(labelled(t.reports.last30));
  expect(onPreset.mock.calls).toEqual([['lastMonth'], ['last30']]);
  expect(location).not.toHaveBeenCalled();
  await press(labelled(t.reports.year));
  expect(labelled(`2027, ${w.currentYear}`)).toBeDefined();
  expect(alert()).toBe(w.yearsError);
  await press(labelled(t.retry));
  expect(alert()).toBeUndefined();
  expect(labelled(`2025, ${w.wholeYear}`)).toBeDefined();
});

it('offers this year and the previous one when the salon has no start date', async () => {
  const w = reportPeriodWords.pl;
  const { show, location } = open('year');
  location.mockResolvedValueOnce({} as Location);
  await show();
  expect(labelled(`2026, ${w.wholeYear}`)).toBeDefined();
  expect(labelled(`2025, ${w.wholeYear}`)).toBeUndefined();
  expect(alert()).toBeUndefined();
});
