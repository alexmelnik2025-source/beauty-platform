import { act, Children, createElement as h, isValidElement, useState, type ReactNode } from 'react';
import { StyleSheet, type TextProps, type ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { CalendarGrid } from '../src/CalendarGrid';
import { CalendarColumnHeader } from '../src/CalendarColumnHeader';
import { DICTIONARIES } from '../src/i18n';
import { MonthCalendar } from '../src/screens/MonthCalendar';

type Control = {
  children: ReactNode;
  accessibilityLabel: string;
  'aria-expanded': boolean;
  onPress(): void;
};
const headers = new Map<string, Control>();
const widths: number[] = [];
let calendar: ViewProps;

vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  Animated: { View: ({ children }: ViewProps) => children },
  Text: () => null,
  ScrollView: ({ children }: ViewProps) => {
    widths.length = 0;
    return children;
  },
  View: (props: ViewProps) => {
    if (props.testID === 'month-calendar') {
      calendar = props;
      return null;
    }
    // Mount the actual headers without the appointment gestures below them.
    if (props.testID?.startsWith('calendar-column-')) {
      widths.push(Number(StyleSheet.flatten(props.style)?.width));
      return Children.toArray(props.children).find(
        (child) => isValidElement(child) && child.type === CalendarColumnHeader,
      );
    }
    return props.children;
  },
}));
vi.mock('../src/CalendarNowLine', () => ({
  CalendarNow: ({ children }: ViewProps) => children,
  HourScale: () => null,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: () => null,
  Pressable: (props: Control) => {
    headers.set(props.accessibilityLabel, props);
    return null;
  },
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
  headers.clear();
  vi.unstubAllGlobals();
});

type Cell = Control & {
  testID?: string;
  disabled?: boolean;
  accessibilityState?: { selected: boolean };
};
function cells(children: ReactNode) {
  return Children.toArray(children).flatMap((child) =>
    isValidElement<Cell>(child) ? [child.props] : [],
  );
}

it('keeps the Sunday–Monday selection across leap February and March in both layouts', () => {
  const onPick = vi.fn();
  function Picker() {
    const [month, onMonth] = useState('2032-02-01');
    return h(MonthCalendar, {
      month,
      onMonth,
      onPick,
      min: '2032-02-29',
      from: '2032-02-29',
      to: '2032-03-01',
      locale: 'en',
      t: DICTIONARIES.en,
      disabled: false,
    });
  }
  act(() => root.render(h(Picker)));
  const navigation = () => cells(cells(calendar.children)[0]!.children);
  const weeks = () =>
    cells(cells(calendar.children)[1]!.children)
      .slice(1)
      .map((row) => cells(row.children));
  const measure = (width: number) =>
    act(() =>
      calendar.onLayout!({ nativeEvent: { layout: { width } } } as Parameters<
        NonNullable<ViewProps['onLayout']>
      >[0]),
    );
  measure(640);
  expect(weeks().at(-1)?.[6]).toMatchObject({
    testID: 'pick-2032-02-29',
    disabled: false,
    accessibilityState: { selected: true },
  });
  expect(navigation()[0]?.disabled).toBe(true);
  measure(320);
  const leapDay = cells(calendar.children).at(-1)!;
  expect(cells(leapDay.children)[0]?.children).toBe('29 · Sunday');
  leapDay.onPress();
  act(() => navigation()[2]!.onPress());
  expect(navigation()[1]?.children).toBe('March 2032');
  const march = cells(calendar.children).slice(1);
  expect(march).toHaveLength(31);
  expect(cells(march[0]!.children)[0]?.children).toBe('1 · Monday');
  expect(march.filter((day) => day.accessibilityState?.selected).map((day) => day.testID)).toEqual([
    'pick-2032-03-01',
  ]);
  march[0]!.onPress();
  measure(640);
  expect(weeks()[0]?.[0]?.testID).toBe('pick-2032-03-01');
  expect(navigation()[0]?.disabled).toBe(false);
  act(() => navigation()[0]!.onPress());
  expect(navigation()[1]?.children).toBe('February 2032');
  expect(
    weeks()
      .flat()
      .filter((day) => day.accessibilityState?.selected)
      .map((day) => day.testID),
  ).toEqual(['pick-2032-02-29']);
  expect(onPick.mock.calls).toEqual([['2032-02-29'], ['2032-03-01']]);
});

it('switches between near-identical long staff names at 320 px without sharing shift details', () => {
  const t = DICTIONARIES.pl;
  const date = '2032-02-29';
  const prefix = 'Władysława-Małgorzata Wiśniewska-Kowalewska-'.repeat(3);
  const working = prefix + 'Nowak';
  const away = prefix + 'Nowacka';
  act(() =>
    root.render(
      h(CalendarGrid, {
        date,
        t,
        api: new BusinessApi('', { get: vi.fn(), set: vi.fn() }),
        salon: {
          orgId: 'o',
          orgName: 'Salon',
          locationId: 'a',
          locationName: 'Salon',
          city: 'Warszawa',
          role: 'owner',
          currency: 'PLN',
        },
        calendar: {
          from: date,
          to: date,
          appointments: [],
          blocks: [],
          timeOff: [],
          location: {
            id: 'a',
            name: 'Salon',
            timezone: 'Europe/Warsaw',
            currency: 'PLN',
            slotStepMinutes: 15,
          },
          staff: [
            {
              id: '1',
              displayName: working,
              days: [{ date, intervals: [{ start: '09:00', end: '17:00' }] }],
            },
            { id: '2', displayName: away, days: [] },
          ],
        },
        filter: null,
        mine: null,
        rights: null,
        targets: [],
        onAction: vi.fn(),
        onVisit: vi.fn(),
        refresh: vi.fn(),
        lock: vi.fn(),
      }),
    ),
  );
  const first = working + ' · 09:00–17:00';
  const second = away + ' · ' + t.day.offDuty;
  const initialWidths = [...widths];
  expect(initialWidths).toHaveLength(2);
  expect(initialWidths[0]).toBeLessThan(320);
  function check(label: string, expanded: boolean, lines: string[]) {
    const button = headers.get(label)!;
    expect(button['aria-expanded']).toBe(expanded);
    const texts = Children.toArray(button.children).flatMap((child) =>
      isValidElement<TextProps>(child) ? [child.props] : [],
    );
    expect(texts.map((text) => text.children)).toEqual(lines);
    for (const text of texts) {
      expect(text.numberOfLines).toBe(1);
      expect(StyleSheet.flatten(text.style)?.maxWidth).toBe('100%');
    }
    expect(widths).toEqual(initialWidths);
  }
  function press(label: string) {
    const button = headers.get(label)!;
    headers.clear();
    act(() => button.onPress());
  }
  press(first);
  check(first, true, ['WW', working, '09:00–17:00']);
  check(second, false, [away, t.day.offDuty]);
  press(second);
  check(first, false, [working]);
  check(second, true, ['WW', away, t.day.offDuty]);
  press(second);
  check(second, false, [away, t.day.offDuty]);
});
