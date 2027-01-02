import { act, createElement, type ReactElement, type ReactNode } from 'react';
import { StyleSheet, type TextProps, type ViewProps } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { INTL_LOCALE } from '../src/day';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { MonthCalendar } from '../src/screens/MonthCalendar';

type Day = ViewProps & { children: ReactElement<TextProps>; disabled: boolean; onPress(): void };
const days = new Map<string, Day>();
let layout: NonNullable<ViewProps['onLayout']>;
let fontScale: number;
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale }),
  View: (props: ViewProps) => {
    if (props.testID === 'month-calendar') {
      layout = props.onLayout!;
      days.clear();
    }
    return props.children;
  },
  Text: () => null,
}));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: () => null,
  Pressable: (props: Day) => {
    days.set(props.testID!, props);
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
  vi.unstubAllGlobals();
});

function measure(width: number) {
  act(() => layout({ nativeEvent: { layout: { width } } } as Parameters<typeof layout>[0]));
}

it.each(LOCALES)(
  'keeps dates readable and selectable in the narrow absence form in %s',
  (locale) => {
    const onPick = vi.fn();
    const render = (scale: number) => {
      fontScale = scale;
      act(() =>
        root.render(
          createElement(MonthCalendar, {
            month: '2028-12-01',
            min: '2028-12-28',
            from: '2028-12-28',
            to: '2028-12-31',
            t: DICTIONARIES[locale],
            locale,
            disabled: false,
            onPick,
            onMonth: vi.fn(),
          }),
        ),
      );
    };
    render(1);
    measure(320 - 32 - 18);
    const last = () => days.get('pick-2028-12-31')!;
    expect(last().children.props.numberOfLines).toBeUndefined();
    measure(308);
    expect(last().children.props.children).toBe(31);
    expect(StyleSheet.flatten(last().style)).toMatchObject({ minWidth: 44, minHeight: 44 });
    render(2);
    expect(last().children.props.numberOfLines).toBeUndefined();
    measure(270);
    expect(days.size).toBe(31);
    expect(days.get('pick-2028-12-27')).toMatchObject({
      disabled: true,
      accessibilityState: { disabled: true, selected: false },
    });
    const full = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
      dateStyle: 'full',
      timeZone: 'UTC',
    });
    const weekday = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
      weekday: 'long',
      timeZone: 'UTC',
    });
    for (const n of [28, 29, 30, 31]) {
      const date = '2028-12-' + n;
      const day = days.get('pick-' + date)!;
      const label = full.format(new Date(date));
      // Finnish says "on Thursday" when the weekday stands before a date.
      expect(day.accessibilityLabel).toBe(
        locale === 'fi' ? label.replace(/^\p{L}+/u, '$&na') : label,
      );
      expect(day.accessibilityState).toEqual({ selected: true, disabled: false });
      expect(StyleSheet.flatten(day.style)).toMatchObject({ minWidth: 44, minHeight: 44 });
      expect(day.children.props.children).toContain(weekday.format(new Date(date)));
      expect(day.children.props.children).toContain(String(n));
      expect(day.children.props.numberOfLines).toBeUndefined();
      expect(day.children.props.adjustsFontSizeToFit).toBe(false);
      day.onPress();
      expect(onPick).toHaveBeenLastCalledWith(date);
    }
  },
);
