import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CalendarNow, HourScale, NowLine } from '../src/CalendarNowLine';
import { DICTIONARIES } from '../src/i18n';
import { CalendarScope } from '../src/screens/CalendarScope';

type Props = ViewProps & { onPress?: () => void };
const nodes = new Map<string, Props>();
function useNode(props: Props) {
  const key = props.testID ?? props.accessibilityLabel;
  useLayoutEffect(() => {
    if (!key) return;
    nodes.set(key, props);
    return () => {
      nodes.delete(key);
    };
  }, [key, props]);
}
function Host(props: Props) {
  useNode(props);
  return props.children;
}

let changeState: (state: string) => void;
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  AppState: {
    currentState: 'active',
    addEventListener: (_: string, listener: typeof changeState) => {
      changeState = listener;
      return { remove: vi.fn() };
    },
  },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: Host,
  Modal: Host,
  ScrollView: Host,
  Text: function Text(props: Props) {
    useNode(props);
    return null;
  },
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Pressable: Host,
  Button: () => null,
  Heading: () => null,
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  root = createRoot({
    nodeType: 1,
    tagName: 'DIV',
    addEventListener: vi.fn(),
    ownerDocument: { addEventListener: vi.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
  onChange.mockClear();
});

const t = DICTIONARIES.pl;
const onChange = vi.fn();
function show(date: string, begin = 0, finish = 240, own = false) {
  const hours = { begin, finish, scale: 2 };
  act(() =>
    root.render([
      h(CalendarScope, { key: 'scope', t, own, onChange }),
      h(CalendarNow, {
        key: 'now',
        date,
        timezone: 'Europe/Warsaw',
        children: [h(HourScale, { key: 'hours', ...hours }), h(NowLine, { key: 'line', ...hours })],
      }),
    ]),
  );
}
function expectTime(time: string, top: number) {
  expect(nodes.get('calendar-now-time')?.children).toBe(time);
  expect(StyleSheet.flatten(nodes.get('calendar-now-line')?.style)?.top).toBe(top);
}
function expectHidden() {
  expect(nodes.has('calendar-now-time')).toBe(false);
  expect(nodes.has('calendar-now-line')).toBe(false);
}
function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

it.each([
  ['2027-03-28', '01:59', 119, '03:00', 180],
  ['2027-10-31', '02:59', 179, '02:00', 120],
] as const)(
  'moves the mounted line with the Warsaw clock on %s',
  (date, before, from, after, to) => {
    vi.setSystemTime(new Date(date + 'T00:59:59Z'));
    show(date);
    expectTime(before, from * 2);
    advance(1100);
    expectTime(after, to * 2);
    advance(60_000);
    expectTime(after.slice(0, 3) + '01', (to + 1) * 2);
  },
);

it('leaves the skipped working hour empty', () => {
  vi.setSystemTime(new Date('2027-03-28T00:59:59Z'));
  show('2027-03-28', 120, 180);
  expectHidden();
  advance(1100);
  expectHidden();
});

it('stays inside working hours when the clock repeats the last hour', () => {
  vi.setSystemTime(new Date('2027-10-31T00:59:59Z'));
  show('2027-10-31', 120, 180);
  expectTime('02:59', 118);
  advance(1100);
  expectTime('02:00', 0);
});

it('keeps the scope picker usable across midnight in the background and a date change', () => {
  vi.setSystemTime(new Date('2027-01-01T22:59:59Z'));
  show('2027-01-01', 1380, 1440);
  expectTime('23:59', 118);
  act(() => nodes.get('calendar-scope')!.onPress!());
  act(() => changeState('background'));
  advance(61_000);
  act(() => changeState('active'));
  expectHidden();
  show('2027-01-02');
  expectTime('00:01', 2);
  const { calendar, allStaff, myCalendar } = t.navigation;
  expect(nodes.get(allStaff)?.['aria-checked']).toBe(true);
  expect(onChange).not.toHaveBeenCalled();
  act(() => nodes.get(myCalendar)!.onPress!());
  expect(onChange.mock.calls).toEqual([[true]]);
  show('2027-01-02', 540, 1020, true);
  expectHidden();
  expect(nodes.has('calendar-scope-sheet')).toBe(false);
  expect(nodes.get('calendar-scope')?.accessibilityLabel).toBe(calendar + ': ' + myCalendar);
});
