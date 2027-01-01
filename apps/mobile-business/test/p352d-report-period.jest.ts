import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import {
  Children,
  isValidElement,
  act,
  createElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { StyleSheet, type ViewStyle, type StyleProp } from 'react-native';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ReportPeriodSheet } from '../src/screens/ReportPeriodSheet';
import { reportPeriodWords } from '../src/screens/reportPeriodWords';

type Control = {
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  testID?: string;
  style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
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
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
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
const t = DICTIONARIES.en;
const w = reportPeriodWords.en;
const salon = {
  orgId: 'org',
  orgName: 'Org',
  locationId: 'loc',
  locationName: 'Salon',
  city: 'Warsaw',
  currency: 'PLN',
  role: 'owner',
} as const;

function setup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const location = jest.spyOn(api, 'location');
  const onRange = jest.fn();
  const onPreset = jest.fn(() => root.render(null));
  const show = (open: 'to' | 'year', period: 'custom' | 'year' = 'custom') =>
    act(async () =>
      root.render(
        createElement(ReportPeriodSheet, {
          api,
          salon,
          timeZone: 'Europe/Warsaw',
          today: '2029-01-15',
          locale: 'en',
          t,
          open,
          range: { from: '2029-01-01', to: period === 'year' ? '2029-01-15' : '2029-01-10' },
          period,
          onRange,
          onPreset,
          onClose: jest.fn(),
        }),
      ),
    );
  return { show, location, onRange, onPreset };
}

it('restarts at an earlier end across New Year and accepts a second tap for that day alone', async () => {
  const { show, onRange } = setup();
  await show('to');
  await press(arrow(t.day.previousMonth));
  await press(day('2028-12-31'));
  expect(labelled(`${t.schedule.from}: 31 December 2028`)).toBeDefined();
  expect(labelled(`${t.schedule.to}: ${w.choose}`)?.accessibilityState?.selected).toBe(true);
  expect(labelled(t.reports.showReport)).toBeUndefined();
  await press(arrow(t.day.nextMonth));
  expect(day('2029-01-01')?.accessibilityState?.selected).toBe(false);
  await press(arrow(t.day.previousMonth));
  await press(day('2028-12-31'));
  expect(day('2028-12-30')?.accessibilityState?.selected).toBe(false);
  expect(day('2028-12-31')?.accessibilityState?.selected).toBe(true);
  expect(onRange).not.toHaveBeenCalled();
  await press(labelled(t.reports.showReport));
  expect(onRange.mock.calls).toEqual([[{ from: '2028-12-31', to: '2028-12-31' }]]);
});

function styleOf(control?: Control) {
  const style = control?.style;
  return StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style);
}

function cells(row: Control) {
  return Children.toArray(row.children).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props] : [],
  );
}

it('aligns a Sunday start under the last heading and Monday under the first at 320px and 200% text', async () => {
  const { show } = setup();
  await show('to');
  await press(labelled('January 2029'));
  await press(labelled(w.nextYear));
  expect(styleOf(labelled('September 2030'))).toMatchObject({ flexBasis: '45%' });
  await press(labelled('September 2030'));
  const firstWeek = find((c) => cells(c).some((cell) => cell.testID === 'pick-2030-09-01'));
  expect(styleOf(firstWeek)).toMatchObject({ marginHorizontal: -10 });
  const rows = [...mounted].map(cells).filter((row) => row.length === 7);
  expect(rows[0]?.map((c) => c.children)).toEqual(['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
  expect(rows[1]?.map((c) => c.testID)).toEqual([...Array(6).fill(undefined), 'pick-2030-09-01']);
  expect(rows[2]?.[0]?.testID).toBe('pick-2030-09-02');
  expect(day('2030-09-01')?.accessibilityLabel).toBe('Sunday, 1 September 2030');
  expect(day('2030-09-02')?.accessibilityLabel).toBe('Monday, 2 September 2030');
});

it.each(['success', 'failure'])(
  'ignores a late %s after choosing this year and reopening the list',
  async (outcome) => {
    const { show, location, onPreset, onRange } = setup();
    let resolve!: (value: Location) => void;
    let reject!: (error: Error) => void;
    const old = new Promise<Location>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    location
      .mockReturnValueOnce(old)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ createdAt: 'invalid' } as Location);
    const current = `2029, ${w.currentYear}`;
    await show('year');
    expect(find((c) => c.children === t.loading)).toBeDefined();
    await press(labelled(current));
    expect(onPreset.mock.calls).toEqual([['year']]);
    expect(location.mock.calls[0]?.[2]?.aborted).toBe(true);
    await show('year', 'year');
    expect(find((c) => c.children === w.yearsError)).toBeDefined();
    await press(labelled(t.retry));
    expect(labelled(`2028, ${w.wholeYear}`)).toBeDefined();
    await act(async () => {
      if (outcome === 'success') resolve({ createdAt: '2020-01-01T00:00:00Z' } as Location);
      else reject(new Error('late'));
    });
    expect(labelled(current)?.accessibilityState?.selected).toBe(true);
    expect(labelled(`2027, ${w.wholeYear}`)).toBeUndefined();
    expect(labelled(t.retry)).toBeUndefined();
    expect(find((c) => c.children === w.yearsError)).toBeUndefined();
    expect(onRange).not.toHaveBeenCalled();
    expect(onPreset).toHaveBeenCalledTimes(1);
  },
);
