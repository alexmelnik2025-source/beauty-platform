import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type ViewProps } from 'react-native';
import { pl as t } from '../src/locales/pl';
import { SettleWindow } from '../src/screens/SettleWindow';

type Control = ViewProps & { numberOfLines?: number; onPress?: () => Promise<void> };
const mounted = new Set<Control>();
function MockControl(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
}
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Keyboard: { dismiss: jest.fn() },
  ScrollView: MockControl,
  View: MockControl,
  Text: MockControl,
  Pressable: MockControl,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {}, innerWidth: 320, innerHeight: 640 },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: jest.fn(),
    ownerDocument: { addEventListener: jest.fn() },
  });
});
afterEach(() => {
  act(() => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

const button = (label: string) =>
  [...mounted].find((c) => c.accessibilityRole === 'button' && c.accessibilityLabel === label);
const press = (label: string) => button(label)!.onPress!();
const text = (value: string) => [...mounted].find((c) => c.children === value);
const shift = {
  date: '2027-01-02',
  staffId: 'staff',
  required: false,
  missing: 1_000_002,
  missingGrosze: 12_345_678_901,
};
function show(settle: typeof shift, onSettle: () => void, onClose = jest.fn()) {
  act(() =>
    root.render(
      h(SettleWindow, {
        t,
        locale: 'pl',
        currency: 'PLN',
        today: shift.date,
        settle,
        onSettle,
        onClose,
        onSignOut: jest.fn(),
      }),
    ),
  );
}

it('keeps both summary rows wrappable at 320px for a million outstanding visits', () => {
  show(shift, jest.fn());
  const rows = [...mounted].filter(
    (c) => c.accessible && StyleSheet.flatten(c.style)?.flexDirection === 'row',
  );
  expect(rows).toHaveLength(2);
  for (const row of rows) expect(StyleSheet.flatten(row.style)?.flexWrap).toBe('wrap');
  const amount = [...mounted].find(
    (c) => typeof c.children === 'string' && c.children.includes('zł'),
  );
  expect(String(amount?.children).replace(/[\s\u200b]/g, '')).toBe('123456789,01zł');
  for (const cell of [
    text(t.accounting.missing),
    text('1000002 wizyty'),
    text(t.reminder.sum),
    amount,
  ]) {
    expect(StyleSheet.flatten(cell!.style)?.flexShrink).toBe(1);
    expect(cell!.numberOfLines).toBeUndefined();
  }
});

it('switches an optional reminder to final review when the last visits disappear', async () => {
  const open = jest.fn();
  const close = jest.fn();
  show(shift, open, close);
  expect(button(t.reminder.now)).toBeDefined();
  expect(text(t.reminder.sum)).toBeDefined();
  show({ ...shift, missing: 0 }, open, close);
  expect(text(t.reminder.review)).toBeDefined();
  expect(text(t.accounting.missing)).toBeUndefined();
  expect(text(t.reminder.sum)).toBeUndefined();
  expect(text('1000002 wizyty')).toBeUndefined();
  expect(button(t.reminder.now)).toBeUndefined();
  expect(button(t.reminder.later)).toBeDefined();
  await press(t.accounting.finish);
  expect(open).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
});

it('isolates a late failure after dismissal from the next day and retries with the latest handler', async () => {
  const old = Promise.withResolvers<void>();
  const current = Promise.withResolvers<void>();
  const close = jest.fn(() => root.render(null));
  show({ ...shift, date: '2027-01-01' }, () => old.promise, close);
  const first = press(t.reminder.now);
  act(() => {
    void press(t.reminder.later);
  });
  expect(mounted.size).toBe(0);

  const required = { ...shift, required: true };
  const open = jest.fn(() => current.promise);
  show(required, open);
  const second = press(t.reminder.open);
  old.reject(new Error('Previous day offline'));
  await expect(first).rejects.toThrow('Previous day offline');
  const retry = jest.fn();
  show(required, retry);
  await press(t.reminder.open);
  expect(retry).not.toHaveBeenCalled();
  current.reject(new Error('Connection lost'));
  await expect(second).rejects.toThrow('Connection lost');
  await press(t.reminder.open);
  expect(retry).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});
