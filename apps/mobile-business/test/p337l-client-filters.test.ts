import { FilterChip, ClientFiltersSheet } from '../src/screens/ClientFiltersSheet';
import { StyleSheet } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import React, { act, createElement, type ReactNode } from 'react';
import type { BusinessApi, CustomerList } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ClientsScreen } from '../src/screens/ClientsScreen';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  a11yLabel?: string;
  checked?: boolean;
  accessibilityViewIsModal?: boolean;
  onAccessibilityEscape?: () => void;
  onTouchStart?: (e: unknown) => void;
  onTouchEnd?: (e: unknown) => void;
  onTouchCancel?: () => void;
  style?: object;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  accessibilityState?: object;
  accessibilityRole?: string;
};
let controls: Control[];
let rows: CustomerList | undefined;
function collect(node: ReactNode) {
  React.Children.forEach(node, (child) => {
    if (!React.isValidElement<Control>(child)) return;
    controls.push(child.props);
    collect(child.props.children);
  });
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
  Modal: (props: Control) => {
    controls.push(props);
    collect(props.children);
    return null;
  },
  FlatList: (props: {
    data?: CustomerList;
    ListHeaderComponent: ReactNode;
    ListFooterComponent: ReactNode;
  }) => {
    rows = props.data;
    controls = [];
    collect(props.ListHeaderComponent);
    collect(props.ListFooterComponent);
    return null;
  },
}));
vi.mock('../src/screens/ClientContactsFields', () => ({
  ClientContactsFields: () => null,
  useClientLayout: () => ({ stacked: false }),
}));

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
});

const t = DICTIONARIES.en;
async function mount(overrides: object) {
  const api = {
    customers: async () => [],
    customerTags: async () => ({ tags: [] }),
    customerSegments: async () => ({}),
    ...overrides,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(ClientsScreen, {
        api,
        t,
        locale: 'en',
        salon: { orgId: 'org', role: 'owner' } as SalonChoice,
        timeZone: 'Europe/Warsaw',
        onBack: vi.fn(),
      }),
    ),
  );
}
async function press(label: string, times = 1) {
  const button = controls.find((c) => (c.label ?? c.accessibilityLabel) === label);
  expect(button?.onPress, label).toBeDefined();
  await act(async () => {
    for (let i = 0; i < times; i++) button!.onPress!();
  });
}

vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Pressable: (props: Control) => {
    controls.push(props);
    collect(props.children);
    return null;
  },
}));
const c = t.clients;
const open = (count = 0) => press(c.filters + ' (' + count + ')');
it('shows zero matches, explains the empty segment and clears combined filters twice safely', async () => {
  const customers = vi
    .fn()
    .mockResolvedValueOnce([{ id: '1', name: 'Anna' }])
    .mockResolvedValue([]);
  await mount({
    customers,
    customerTags: async () => ({}),
    customerSegments: async () => ({ birthdays: 0 }),
  });
  await open();
  await press(c.birthdays + ' · 0');
  await press(c.showResults + ' (0)');
  expect(controls.some((p) => p.children === c.birthdaysNone)).toBe(true);
  expect(controls.some((p) => p.children === c.filtersHint)).toBe(true);
  await open(1);
  await press(c.consented);
  expect(customers.mock.calls.at(-1)?.slice(5, 7)).toEqual([7, true]);
  customers.mockResolvedValue([{ id: '2', name: 'Anna' }]);
  const before = customers.mock.calls.length;
  await press(c.clearFilters, 2);
  expect(customers).toHaveBeenCalledTimes(before + 1);
  expect(customers.mock.calls.at(-1)?.slice(5, 7)).toEqual([0, false]);
  expect(rows).toEqual([{ id: '2', name: 'Anna' }]);
  expect(controls.some((p) => p.label === c.showResults + ' (1)')).toBe(true);
});
it('recovers after a failed filter and ignores a late page after reset and dismissal', async () => {
  let finish!: (page: CustomerList) => void;
  const customers = vi
    .fn()
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce([])
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue([{ id: 'fresh', name: 'Anna' }]);
  await mount({ customers });
  await open();
  await press(c.birthdays);
  expect(controls.some((p) => p.children === t.error.network)).toBe(true);
  await press(c.clearFilters);
  await press(c.birthdays);
  const signal = customers.mock.calls.at(-1)?.[13];
  await press(c.clearFilters);
  await press(c.showResults + ' (1)');
  expect(signal.aborted).toBe(true);
  await act(async () => finish([]));
  expect(rows).toEqual([{ id: 'fresh', name: 'Anna' }]);
});
it('keeps the sheet open when a second finger remains outside the drag area', () => {
  controls = [];
  const onClose = vi.fn();
  act(() =>
    root.render(
      createElement(ClientFiltersSheet, {
        title: c.filters,
        closeLabel: t.clientCard.cancel,
        onClose,
        children: null,
      }),
    ),
  );
  expect(controls[0]?.accessibilityLabel).toBe(c.filters);
  expect(controls.find((p) => p.accessibilityViewIsModal)?.style).toMatchObject({
    maxHeight: '90%',
  });
  expect(controls.some((p) => p.a11yLabel === t.clientCard.cancel)).toBe(true);
  const drag = controls.find((p) => p.onTouchStart)!;
  const start = () => drag.onTouchStart!({ nativeEvent: { touches: [{ pageX: 0, pageY: 0 }] } });
  const end = (remaining: number, x = 0) =>
    drag.onTouchEnd!({
      nativeEvent: { touches: Array(remaining), changedTouches: [{ pageX: x, pageY: 48 }] },
    });
  start();
  end(1);
  start();
  drag.onTouchCancel!();
  end(0);
  start();
  end(0, 40);
  expect(onClose).not.toHaveBeenCalled();
  start();
  end(0);
  end(0);
  expect(onClose).toHaveBeenCalledTimes(1);
  controls.find((p) => p.accessibilityViewIsModal)!.onAccessibilityEscape!();
  expect(onClose).toHaveBeenCalledTimes(2);
});
it('keeps long radio labels scalable and wrappable on narrow sheets', () => {
  controls = [];
  const label = 'Очень длинная метка постоянного клиента салона · 123';
  act(() =>
    root.render(
      createElement(FilterChip, { label, role: 'radio', checked: true, onPress: vi.fn() }),
    ),
  );
  const [chip, caption] = controls;
  expect(chip).toMatchObject({
    accessibilityLabel: label,
    accessibilityRole: 'radio',
    accessibilityState: { checked: true },
  });
  expect(StyleSheet.flatten(chip!.style)).toMatchObject({
    maxWidth: '100%',
    minWidth: 44,
    minHeight: 44,
  });
  expect(StyleSheet.flatten(caption!.style)).toMatchObject({ maxWidth: '100%' });
  expect(caption!.numberOfLines).toBeUndefined();
  expect(caption!.allowFontScaling).not.toBe(false);
});
