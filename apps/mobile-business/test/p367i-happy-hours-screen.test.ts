import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { fill } from '../src/i18n';
import { BusinessApi } from '../src/api';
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
  a11yLabel?: string;
  role?: string;
  scrollEnabled?: boolean;
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  children?: ReactNode;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  onLayout?: (e: { nativeEvent: { layout: { height: number; width: number } } }) => void;
  style?: StyleProp<ViewStyle>;
  error?: string;
  horizontal?: boolean;
  contentContainerStyle?: StyleProp<ViewStyle>;
};
const controls = new Set<Control>();
function control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return typeof props.children === 'string' ? null : props.children;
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
  Card: control,
  Heading: control,
  Pressable: control,
  Button: control,
  ErrorText: control,
}));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: control }));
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
const rule: Rule = {
  id: 'a',
  kind: 'hours',
  lastMinuteHours: null,
  weekdays: [1],
  start: '00:00',
  end: '02:00',
  discountPercent: 20,
  staffIds: [],
  serviceIds: [],
};
async function open(rules: Rule[] = []) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'services').mockResolvedValue([]);
  vi.spyOn(api, 'staff').mockResolvedValue([]);
  const read = vi.spyOn(api, 'happyHours').mockResolvedValue({ rules });
  const write = vi.spyOn(api, 'saveHappyHours').mockRejectedValue(new Error('Unexpected save'));
  await act(async () =>
    root.render(
      createElement(HappyHoursScreen, {
        api,
        salon,
        t: pl,
        locale: 'pl',
        onBack: () => root.render(null),
      }),
    ),
  );
  return { api, read, write };
}
function find(label: string) {
  const item = [...controls].find(
    (c) => c.a11yLabel === label || c.label === label || c.accessibilityLabel === label,
  );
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

const sunday = shortWeekday(7, 'pl');
async function schedule(day: string, start: string, end: string) {
  await press(h.add);
  await press(h.scheduled);
  await press(day);
  type(h.start, start);
  type(h.end, end);
  type(h.percent, '20');
}

it('rechecks an empty salon on return and shows the first externally created rule', async () => {
  const { api, read, write } = await open();
  expect([...controls]).toContainEqual(
    expect.objectContaining({ role: 'status', children: h.empty }),
  );
  expect([...controls].some((c) => c.label === h.remove)).toBe(false);
  await press(h.back);
  read.mockResolvedValue({ rules: [rule] });
  await act(async () =>
    root.render(
      createElement(HappyHoursScreen, {
        api,
        salon,
        t: pl,
        locale: 'pl',
        onBack: vi.fn(),
      }),
    ),
  );
  expect(read).toHaveBeenCalledTimes(2);
  expect(visible(h.empty)).toBe(false);
  expect(visible(monday + ' · 00:00–02:00')).toBe(true);
  expect(write).not.toHaveBeenCalled();
});

it('rejects a night spanning two days and saves both sides of midnight separately', async () => {
  const { read, write } = await open();
  const evening = { ...rule, id: 'sun', weekdays: [7], start: '23:00', end: '24:00' };
  await schedule(sunday, '23:00', '02:00');
  await press(h.save);
  expect(find(h.end).error).toBe(h.problem.hours);
  expect(read).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
  type(h.end, '24:00');
  expect(find(h.end).error).toBeUndefined();
  write.mockResolvedValueOnce({ rules: [evening] });
  await press(h.save);
  expect(write).toHaveBeenNthCalledWith(
    1,
    'org',
    'loc',
    [expect.objectContaining({ weekdays: [7], start: '23:00', end: '24:00', discountPercent: 20 })],
    [],
  );
  expect(visible(h.empty)).toBe(false);
  read.mockResolvedValue({ rules: [evening] });
  write.mockResolvedValueOnce({ rules: [evening, rule] });
  await schedule(monday, '00:00', '02:00');
  await press(h.save);
  expect(write).toHaveBeenNthCalledWith(
    2,
    'org',
    'loc',
    [
      expect.objectContaining({ weekdays: [7], start: '23:00', end: '24:00' }),
      expect.objectContaining({ weekdays: [1], start: '00:00', end: '02:00', discountPercent: 20 }),
    ],
    ['sun'],
  );
  expect(visible(sunday + ' · 23:00–24:00')).toBe(true);
  expect(visible(monday + ' · 00:00–02:00')).toBe(true);
});

it('retries a failed removal against fresh ids without losing an edited overlapping discount', async () => {
  const other = { ...rule, id: 'b', start: '01:00', end: '03:00', discountPercent: 10 };
  const { read, write } = await open([rule, other]);
  await press(fill(h.removeOne, { what: monday + ' · 00:00–02:00' }));
  write.mockRejectedValueOnce(new Error('Connection lost'));
  await press(h.removeYes);
  expect(write).toHaveBeenCalledWith(
    'org',
    'loc',
    [expect.objectContaining({ discountPercent: 10 })],
    ['a', 'b'],
  );
  expect(visible(pl.error.network)).toBe(true);
  expect(visible(h.removeAsk)).toBe(true);
  expect(visible('−20%')).toBe(true);
  expect(visible('−10%')).toBe(true);
  const updated = { ...other, id: 'c', discountPercent: 35, serviceIds: ['cut'] };
  read.mockResolvedValue({ rules: [updated, { ...rule, id: 'd' }] });
  write.mockResolvedValueOnce({ rules: [updated] });
  await press(h.removeYes);
  expect(write).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenLastCalledWith(
    'org',
    'loc',
    [
      expect.objectContaining({
        start: '01:00',
        end: '03:00',
        discountPercent: 35,
        serviceIds: ['cut'],
      }),
    ],
    ['c', 'd'],
  );
  expect(visible(pl.error.network)).toBe(false);
  expect(visible(h.removeAsk)).toBe(false);
  expect(visible(h.removed)).toBe(true);
  expect(visible('−20%')).toBe(false);
  expect(visible('−35%')).toBe(true);
});

it('keeps the last weekday selectable in a scrolling row at 320 px with normal text', async () => {
  await open();
  await press(h.add);
  await press(h.scheduled);
  const heading = [...controls].find((c) => c.children === h.scheduled && c.onLayout)!;
  const screen = [...controls].find((c) => c.contentContainerStyle && !c.horizontal)!;
  const padding = Number(StyleSheet.flatten(screen.contentContainerStyle)?.padding);
  const width = 320 - 2 * padding;
  act(() => heading.onLayout!({ nativeEvent: { layout: { width, height: 22 } } }));
  const row = [...controls].find((c) => c.horizontal);
  expect(row?.scrollEnabled).toBe(true);
  expect(React.Children.count(row?.children)).toBe(7);
  const minimumWidth = Array.from({ length: 7 }, (_, i) => {
    const chip = find(shortWeekday(i + 1, 'pl'));
    return Number(StyleSheet.flatten(chip.style)?.minWidth);
  }).reduce((sum, size) => sum + size, 0);
  expect(minimumWidth).toBeGreaterThan(width);
  await press(sunday);
  expect(find(sunday).accessibilityState?.selected).toBe(true);
  expect(find(monday).accessibilityState?.selected).toBe(false);
});
