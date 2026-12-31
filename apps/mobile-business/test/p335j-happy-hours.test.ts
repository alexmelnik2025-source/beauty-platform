import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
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
  accessibilityLabel?: string;
  accessibilityState?: { selected?: boolean };
  children?: ReactNode;
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  onLayout?: (e: { nativeEvent: { layout: { height: number; width: number } } }) => void;
  value?: string;
  error?: string;
  horizontal?: boolean;
  contentContainerStyle?: unknown;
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
  const write = vi.spyOn(api, 'saveHappyHours').mockResolvedValue({ rules: [...rules, rule] });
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
  return { read, write };
}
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
async function fill() {
  await press(h.add);
  await press(h.scheduled);
  await press(monday);
  type(h.start, '0:00');
  type(h.end, '02:00');
  type(h.percent, '20');
}

it('keeps overlapping discounts through midnight, retries a failed write and ignores a second tap', async () => {
  const existing = { ...rule, id: 'b', end: '24:00', discountPercent: 10 };
  const { write } = await open([existing]);
  write.mockRejectedValueOnce(new TypeError());
  await fill();
  const save = find(h.save).onPress!;
  await act(async () => {
    save();
    save();
  });
  expect(write).toHaveBeenCalledOnce();
  expect(visible(pl.error.network)).toBe(true);
  expect(find(h.percent).value).toBe('20');
  await press(h.save);
  expect(write).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenLastCalledWith(
    'org',
    'loc',
    [
      expect.objectContaining({ weekdays: [1], start: '00:00', end: '24:00', discountPercent: 10 }),
      expect.objectContaining({ weekdays: [1], start: '00:00', end: '02:00', discountPercent: 20 }),
    ],
    ['b'],
  );
  expect(visible(h.saved)).toBe(true);
  expect(visible('−10%') && visible('−20%')).toBe(true);
});

it('labels invalid fields and wraps weekdays at 320px with double-height text', async () => {
  const { read, write } = await open();
  expect(visible(h.empty)).toBe(true);
  await fill();
  act(() =>
    [...controls].find((c) => c.children === h.scheduled)!.onLayout!({
      nativeEvent: { layout: { width: 320 - 40, height: 40 } },
    }),
  );
  expect([...controls].find((c) => c.horizontal === false)?.contentContainerStyle).toContainEqual(
    expect.objectContaining({ flexWrap: 'wrap' }),
  );
  expect(find(monday).accessibilityState?.selected).toBe(true);
  for (const label of [h.start, h.end, h.percent]) {
    expect(visible(label)).toBe(true);
    expect(find(label).accessibilityLabel).toBe(label);
  }
  type(h.start, '23:55');
  type(h.end, '00:00');
  await press(h.save);
  expect(find(h.end).error).toBe(h.problem.hours);
  type(h.end, '24:00');
  for (const value of ['0', '100%']) {
    type(h.percent, value);
    await press(h.save);
    expect(find(h.percent).error).toBe(h.problem.percent);
  }
  expect(read).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
});

it('does not write after leaving during the refresh', async () => {
  const { read, write } = await open();
  await fill();
  let finish!: () => void;
  read.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve({ rules: [] });
    }),
  );
  await press(h.save);
  await press(h.back);
  await act(async () => finish());
  expect(write).not.toHaveBeenCalled();
});

it.each([{ id: undefined }, { staffIds: [null] }, { serviceIds: [''] }, { start: ['00:00'] }])(
  'does not replace incomplete rules %j',
  async (invalid) => {
    const { read, write } = await open();
    await fill();
    read.mockResolvedValueOnce({
      rules: [{ ...rule, end: '24:00', ...invalid } as unknown as Rule],
    });
    await press(h.save);
    expect(write).not.toHaveBeenCalled();
    expect(find(h.percent).value).toBe('20');
    await press(h.save);
    expect(write).toHaveBeenCalledOnce();
    expect(visible(h.saved)).toBe(true);
  },
);

it('never removes two overlapping rules with the same server id', async () => {
  const { write } = await open([rule, { ...rule, end: '24:00' }]);
  await press(h.remove);
  await press(h.removeYes);
  expect(write).not.toHaveBeenCalled();
  expect(visible(pl.error.network)).toBe(true);
});
