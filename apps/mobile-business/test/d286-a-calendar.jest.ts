import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, type ReactNode } from 'react';
import type { Calendar } from '../src/api';
import {
  CalendarNavigation,
  useCalendarJump,
  useCalendarNavigation,
} from '../src/calendarNavigation';
import { DICTIONARIES } from '../src/i18n';
import { MonthCalendar } from '../src/screens/MonthCalendar';

const mockText = jest.fn((_props: { children: ReactNode }) => null);
jest.mock('react-native', () => ({
  View: ({ children }: { children: ReactNode }) => children,
  Text: (props: { children: ReactNode }) => mockText(props),
  StyleSheet: { create: (styles: object) => styles },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
jest.mock('../src/ui', () => ({
  Button: () => null,
  Pressable: ({ children }: { children: ReactNode }) => children,
  colors: {},
}));

const { createRoot } = jest.requireActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
const frame = jest.fn(() => 1);
beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: frame,
    cancelAnimationFrame: jest.fn(),
  });
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => root.unmount());
  for (const key of [
    'window',
    'IS_REACT_ACT_ENVIRONMENT',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ])
    Reflect.deleteProperty(globalThis, key);
});

it('does not replay a pending hour when the employee leaves the loading day and later returns', () => {
  let nav!: ReturnType<typeof useCalendarNavigation>;
  function Day({ date, calendar }: { date: string; calendar: Calendar | null }) {
    nav = useCalendarNavigation();
    useCalendarJump(calendar, date, null);
    return null;
  }
  function show(date: string, calendar: Calendar | null = null) {
    act(() =>
      root.render(
        h(CalendarNavigation, { timeZone: 'Europe/Warsaw', children: h(Day, { date, calendar }) }),
      ),
    );
  }
  show('2026-12-30');
  const date = '2026-12-31';
  nav.jump.current = { date, hour: 17, viewport: { current: null } };
  show(date, { from: '2026-12-30' } as Calendar);
  show(date);
  expect(nav.jump.current?.hour).toBe(17);
  show('2027-01-01');
  show(date, { from: date } as Calendar);
  expect(frame).not.toHaveBeenCalled();
  expect(nav.jump.current).toBeNull();
});

it('fits long Polish weekdays and two-digit dates into seven columns at double text size', () => {
  act(() =>
    root.render(
      h(MonthCalendar, {
        month: '2028-02-01',
        from: '2028-02-29',
        to: '2028-02-29',
        min: '2028-02-01',
        locale: 'pl',
        t: DICTIONARIES.pl,
        disabled: false,
        onMonth: jest.fn(),
        onPick: jest.fn(),
      }),
    ),
  );
  const texts = mockText.mock.calls.map(([props]) => props);
  for (const label of ['niedz.', 29]) {
    expect(texts.find((p) => p.children === label)).toMatchObject({
      numberOfLines: 1,
      adjustsFontSizeToFit: true,
    });
  }
});
