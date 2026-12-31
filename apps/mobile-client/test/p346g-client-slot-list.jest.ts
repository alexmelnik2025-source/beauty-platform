import { afterEach, expect, it, jest } from '@jest/globals';
import { act, createElement as h, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { ScrollView, Text, View } from 'react-native';
import type { Slot } from '../src/api';
import { pl as t } from '../src/locales/pl';
import { StepFooter, StepHeader } from '../src/screens/booking/BookingStepLayout';
import { SlotList } from '../src/screens/booking/SlotList';

type TimeButton = {
  accessibilityLabel: string;
  accessibilityState: { selected: boolean; disabled: boolean };
  disabled: boolean;
  onPress: () => void;
};
const mockMounted = new Set<TimeButton>();
jest.mock('../src/ui', () => ({
  colors: {},
  Button: () => null,
  Pressable: function Pressable(props: TimeButton) {
    useLayoutEffect(() => {
      mockMounted.add(props);
      return () => {
        mockMounted.delete(props);
      };
    }, [props]);
    return null;
  },
}));
jest.mock('../src/KeyboardSafe', () => ({ useKeyboardFooter: () => ({ inset: 24 }) }));
jest.mock('../src/screens/useLargeText', () =>
  jest.requireActual('../src/screens/useLargeText.native'),
);
jest.mock('react-native', () => {
  const children = ({ children }: { children: ReactNode }) => children;
  return {
    Platform: { OS: 'android' },
    StyleSheet: { create: (styles: unknown) => styles },
    useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
    View: jest.fn(children),
    ScrollView: jest.fn(children),
    Text: jest.fn(() => null),
  };
});

function slot(date: string, time: string): Slot {
  return {
    date,
    time,
    start: date + 'T' + time + ':00+01:00',
    staffIds: ['a'],
    discountPercent: null,
  };
}

function mountList() {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  const pickTime = jest.fn();
  const common = {
    t,
    currency: 'PLN',
    locale: 'pl',
    slotPrices: new Map<string, number>(),
    pickTime,
  } as const;
  return {
    pickTime,
    render: (slots: Slot[] | undefined, busy = false, holdingSlot: Slot | null = null) =>
      act(async () => root.render(h(SlotList, { ...common, slots, busy, holdingSlot }))),
    unmount: () => act(async () => root.unmount()),
  };
}

let list: ReturnType<typeof mountList> | undefined;
afterEach(async () => {
  await list?.unmount();
  list = undefined;
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.clearAllMocks();
});

it('clears the previous day while loading and never transfers a hold to the same clock time', async () => {
  list = mountList();
  const previous = slot('2027-01-04', '14:30');
  const next = slot('2027-01-06', '14:30');
  await list.render([previous], true, previous);
  expect([...mockMounted]).toMatchObject([
    { accessibilityState: { selected: true, disabled: true } },
  ]);
  await list.render(undefined, true, previous);
  expect(mockMounted.size).toBe(0);
  await list.render([], false);
  expect(mockMounted.size).toBe(0);
  const slots = [next];
  await list.render(slots, true, previous);
  expect([...mockMounted]).toMatchObject([
    {
      accessibilityLabel: next.time,
      disabled: true,
      accessibilityState: { selected: false, disabled: true },
    },
  ]);
  await list.render(slots);
  expect([...mockMounted]).toMatchObject([
    { disabled: false, accessibilityState: { selected: false, disabled: false } },
  ]);
  [...mockMounted][0]!.onPress();
  expect(list.pickTime.mock.calls).toEqual([[next]]);
});

it('keeps every quarter hour in its day part and full-width at 320px and 200% text', async () => {
  list = mountList();
  const slots = Array.from({ length: 96 }, (_, i) =>
    slot(
      '2027-01-04',
      String(Math.floor(i / 4)).padStart(2, '0') + ':' + ['00', '15', '30', '45'][i % 4],
    ),
  );
  await list.render(slots);
  const views = jest.mocked(View).mock.calls.map(([props]) => props);
  expect(
    views
      .filter((p) => p.role === 'group')
      .map((p) => [p.accessibilityLabel, (p.children as ReactNode[]).length]),
  ).toEqual([
    [t.book.morning, 48],
    [t.book.afternoon, 24],
    [t.book.evening, 24],
  ]);
  const cells = views.filter((p) => Array.isArray(p.style));
  expect(cells).toHaveLength(slots.length);
  for (const cell of cells)
    expect(Object.assign({}, ...[cell.style].flat())).toMatchObject({ width: '100%' });
  const buttons = [...mockMounted];
  expect(buttons.map((b) => b.accessibilityLabel)).toEqual(slots.map((s) => s.time));
  for (const index of [0, 47, 48, 71, 72, 95]) buttons[index]!.onPress();
  expect(list.pickTime.mock.calls).toEqual([0, 47, 48, 71, 72, 95].map((i) => [slots[i]]));
});

it('wraps step navigation and keeps a long service summary scrollable above the keyboard', () => {
  const progress = 'Krok 2 z 4';
  renderToStaticMarkup(
    h(StepHeader, {
      title: t.book.pickTime,
      back: t.book.back,
      close: t.salon.closePhoto,
      progress,
      busy: false,
      onBack: jest.fn(),
      onClose: jest.fn(),
    }),
  );
  expect(jest.mocked(View).mock.calls.map(([p]) => p.style)).toContainEqual(
    expect.objectContaining({ flexDirection: 'row', flexWrap: 'wrap' }),
  );
  expect(
    jest.mocked(Text).mock.calls.find(([p]) => p.children === progress)?.[0].style,
  ).toMatchObject({ maxWidth: '100%' });
  jest.clearAllMocks();
  const service = 'Koloryzacja włosów i strzyżenie damskie';
  const details = '120 min · Aleksandra Kowalska';
  renderToStaticMarkup(h(StepFooter, { service, details, price: '350 zł', label: t.book.next }));
  expect(jest.mocked(View).mock.calls[0]![0].style).toMatchObject({
    maxHeight: '50%',
    paddingBottom: 24,
  });
  expect(ScrollView).toHaveBeenCalledTimes(1);
  expect(jest.mocked(ScrollView).mock.calls[0]![0].keyboardShouldPersistTaps).toBe('handled');
  for (const value of [service, details]) {
    const text = jest.mocked(Text).mock.calls.find(([p]) => p.children === value)?.[0];
    expect(text?.style).toMatchObject({ flexShrink: 1 });
    expect(text?.numberOfLines).toBeUndefined();
  }
});
