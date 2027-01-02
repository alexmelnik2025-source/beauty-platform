import { act, Children, createElement, isValidElement, useState, type ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DICTIONARIES } from '../src/i18n';
import { pickReportDay } from '../src/reportCalendar';
import { ReportCalendar } from '../src/screens/ReportCalendar';
import { reportPeriodWords } from '../src/screens/reportPeriodWords';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const t = DICTIONARIES.en;
const words = reportPeriodWords.en;
type Props = {
  children?: ReactNode;
  testID?: string;
  a11yLabel?: string;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityState?: { selected?: boolean; expanded?: boolean };
  accessibilityLiveRegion?: string;
  'aria-hidden'?: boolean;
  onPress?: () => void;
  style?: ViewStyle;
};
function elements(node: ReactNode): Props[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Props>(child) ? [child.props, ...elements(child.props.children)] : [],
  );
}

let nodes: Props[];
const picked = vi.fn<(date: string) => void>();
function Probe({ initial }: { initial: string }) {
  const [month, onMonth] = useState(initial);
  const [selection, setSelection] = useState<ReturnType<typeof pickReportDay>>({
    draft: { from: null, to: null },
    active: 'from',
  });
  nodes = elements(
    ReportCalendar({
      month,
      onMonth,
      locale: 'en',
      t,
      range: selection.draft,
      onPick(date) {
        picked(date);
        setSelection(pickReportDay(selection.draft, selection.active, date));
      },
    }),
  );
  return null;
}
function show(initial: string) {
  act(() => root.render(createElement(Probe, { initial })));
}
function button(label: string) {
  const matches = nodes.filter((node) => (node.accessibilityLabel ?? node.a11yLabel) === label);
  expect(matches, label).toHaveLength(1);
  return matches[0]!;
}
function press(label: string) {
  const { onPress } = button(label);
  act(() => onPress!());
}
function days() {
  return nodes.filter((node) => node.testID?.startsWith('pick-'));
}
function selected() {
  return days()
    .filter((day) => day.accessibilityState?.selected)
    .map((day) => day.testID);
}

beforeEach(() => {
  picked.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('crosses New Year both ways and announces the year before committing a month', () => {
  show('2023-12-01');
  press(`${t.day.nextMonth}: January 2024`);
  expect(button('January 2024').accessibilityState?.expanded).toBe(false);
  press(`${t.day.previousMonth}: December 2023`);
  press('December 2023');
  expect(button('December 2023').accessibilityState?.selected).toBe(true);
  press(words.nextYear);
  expect(
    nodes.some((node) => node.accessibilityLiveRegion === 'polite' && node.children === 2024),
  ).toBe(true);
  expect(button('December 2024').accessibilityState?.selected).toBe(false);
  press(words.previousYear);
  press('February 2023');
  expect(days()).toHaveLength(28);
  press('February 2023');
  press(words.nextYear);
  press('February 2024');
  expect(days()).toHaveLength(29);
  expect(picked).not.toHaveBeenCalled();
});

it('marks only the inclusive range across leap day and clears it on a new start', () => {
  show('2024-02-01');
  press('Wednesday, 28 February 2024');
  expect(selected()).toEqual(['pick-2024-02-28']);
  press(`${t.day.nextMonth}: March 2024`);
  press('Saturday, 2 March 2024');
  expect(selected()).toEqual(['pick-2024-03-01', 'pick-2024-03-02']);
  press(`${t.day.previousMonth}: February 2024`);
  expect(selected()).toEqual(['pick-2024-02-28', 'pick-2024-02-29']);
  press('Thursday, 29 February 2024');
  expect(selected()).toEqual(['pick-2024-02-29']);
  expect(picked.mock.calls).toEqual([['2024-02-28'], ['2024-03-02'], ['2024-02-29']]);
});

it.each([
  ['America/New_York', '2024-03-10', 'Sunday, 10 March 2024', 5, 4],
  ['Europe/Warsaw', '2024-10-27', 'Sunday, 27 October 2024', -2, -1],
] as const)(
  'keeps the spoken and picked day through DST in %s',
  (zone, date, label, before, after) => {
    vi.stubEnv('TZ', zone);
    expect(new Date(date).getTimezoneOffset()).toBe(before * 60);
    expect(new Date(date + 'T12:00:00Z').getTimezoneOffset()).toBe(after * 60);
    show(date.slice(0, 8) + '01');
    expect(button(label)).toMatchObject({ accessibilityRole: 'button', testID: 'pick-' + date });
    press(label);
    expect(picked).toHaveBeenCalledWith(date);
    expect(selected()).toEqual(['pick-' + date]);
  },
);

it('aligns the weekday header and all six weeks at 320 px with large text', () => {
  show('2024-09-01');
  const rows = nodes.filter((node) => Children.count(node.children) === 7);
  expect(rows).toHaveLength(7);
  expect(rows[0]?.['aria-hidden']).toBe(true);
  for (const row of rows) {
    expect(StyleSheet.flatten(row.style)).toMatchObject({
      flexDirection: 'row',
      marginHorizontal: -10,
    });
  }
  expect(days()).toHaveLength(30);
  for (const day of days()) {
    expect(StyleSheet.flatten(day.style)).toMatchObject({ flex: 1, minWidth: 0, minHeight: 44 });
  }
  press('September 2024');
  expect(StyleSheet.flatten(button('September 2024').style)).toMatchObject({
    flexBasis: '45%',
    minHeight: 48,
  });
});
