import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { shortWeekday, type Rule } from '../src/happyHours';
import { pl } from '../src/locales/pl';
import {
  HappyHoursScreen,
  promotionList,
  catalogServices,
  catalogStaff,
} from '../src/screens/HappyHoursScreen';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useEffect: vi.fn(),
  useRef: vi.fn(),
  useId: () => 'id',
}));
const reset = vi.fn();
const draft = {
  kind: 'hours',
  weekdays: [7],
  start: '23:55',
  end: '24:00',
  percent: '90',
  staffIds: [],
};
const form = vi.hoisted(() => vi.fn());
vi.mock('../src/formDrafts', () => ({ useFormDraft: form }));

const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  currency: 'PLN',
  role: 'owner' as const,
};
const existing: Rule = {
  id: 'old',
  kind: 'hours',
  lastMinuteHours: null,
  weekdays: [7],
  start: '22:01',
  end: '24:00',
  discountPercent: 15,
  staffIds: ['staff'],
  serviceIds: ['service'],
};
const added: Rule = {
  ...existing,
  id: 'new',
  start: '23:55',
  discountPercent: 90,
  staffIds: [],
  serviceIds: [],
};
const h = pl.happyHours;
type Control = {
  label?: string;
  accessibilityLabel?: string;
  error?: string;
  children?: ReactNode;
  onPress?: () => void;
  onLayout?: (event: { nativeEvent: { layout: { height: number } } }) => void;
  horizontal?: boolean;
  on?: boolean;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
let cleanup: ReturnType<React.EffectCallback>;
afterEach(() => {
  cleanup?.();
  for (const cache of [promotionList, catalogServices, catalogStaff]) cache.clear(salon);
  vi.clearAllMocks();
});

async function mount(rules: Rule[] = [], fields = {}) {
  form.mockReturnValue([{ ...draft, ...fields }, vi.fn(), reset]);
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'staff').mockResolvedValue([]);
  vi.spyOn(api, 'services').mockResolvedValue([]);
  const read = vi.spyOn(api, 'happyHours').mockResolvedValue({ rules });
  const write = vi.spyOn(api, 'saveHappyHours').mockResolvedValue({ rules: [...rules, added] });
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  let i = 0,
    r = 0;
  vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
    const slot = i++;
    if (slot === state.length) state.push(initial);
    return [
      state[slot],
      (value) => {
        state[slot] = value;
      },
    ];
  });
  vi.mocked(useRef).mockImplementation((current: unknown) => (refs[r++] ??= { current }));
  function render() {
    i = r = 0;
    vi.mocked(useEffect).mockClear();
    return controls(HappyHoursScreen({ api, t: pl, locale: 'pl', salon, onBack: vi.fn() }));
  }
  async function load() {
    cleanup?.();
    render();
    cleanup = vi.mocked(useEffect).mock.calls[0]![0]();
    await flush();
  }
  await load();
  return {
    render,
    load,
    read,
    write,
    save: () => render().find((item) => item.label === h.save)!.onPress!(),
  };
}

it.each([
  ['24:00', '24:00', '90', h.start, h.problem.clock],
  ['23:55', '00:00', '90', h.end, h.problem.hours],
  ['00:00', '24:00', '0', h.percent, h.problem.percent],
  ['00:00', '24:00', '100%', h.percent, h.problem.percent],
])('marks the correct field for %s–%s at %s', async (start, end, percent, label, message) => {
  const m = await mount([], { start, end, percent });
  m.save();
  expect(m.render().find((item) => item.accessibilityLabel === label)?.error).toBe(message);
  expect(m.read).toHaveBeenCalledOnce();
  expect(m.write).not.toHaveBeenCalled();
});

it('keeps overlapping rules and submits Sunday through midnight only once', async () => {
  const m = await mount([existing]);
  const press = m.render().find((item) => item.label === h.save)!.onPress!;
  press();
  press();
  await flush();
  expect(m.write).toHaveBeenCalledTimes(1);
  expect(m.write).toHaveBeenCalledWith(
    'org',
    'loc',
    [
      expect.objectContaining({
        start: existing.start,
        end: existing.end,
        discountPercent: 15,
        staffIds: existing.staffIds,
        serviceIds: existing.serviceIds,
      }),
      expect.objectContaining({ weekdays: [7], start: '23:55', end: '24:00', discountPercent: 90 }),
    ],
    ['old'],
  );
  expect(reset).toHaveBeenCalledOnce();
});

it('keeps the draft on a truncated PUT response and reconciles on retry', async () => {
  const m = await mount();
  m.write.mockResolvedValueOnce({ rules: [] });
  m.save();
  await flush();
  expect(reset).not.toHaveBeenCalled();
  expect(m.render().some((item) => item.children === pl.error.network)).toBe(true);
  m.read.mockResolvedValueOnce({ rules: [added] });
  m.save();
  await flush();
  expect(m.write).toHaveBeenCalledOnce();
  expect(reset).toHaveBeenCalledOnce();
});

it.each([
  { weekdays: [8] },
  { kind: 'lastMinute', lastMinuteHours: null },
  { kind: 'lastMinute', lastMinuteHours: 4, weekdays: 'Sunday' },
  { end: '00:00' },
  { start: undefined },
  { discountPercent: 100 },
  { discountPercent: 0 },
])('offers retry for malformed hours %j', async (invalid) => {
  const m = await mount([{ ...existing, ...invalid } as unknown as Rule]);
  const retry = m.render().find((item) => item.label === pl.offline.retry);
  expect(retry).toBeDefined();
  m.read.mockResolvedValueOnce({ rules: [] });
  retry!.onPress!();
  await m.load();
  expect(m.render().some((item) => item.children === h.empty)).toBe(true);
});

it('wraps days and exposes field labels when the heading doubles in height', async () => {
  const m = await mount();
  m.render().find((item) => item.children === h.scheduled)!.onLayout!({
    nativeEvent: { layout: { height: 40 } },
  });
  const items = m.render();
  expect(items.some((item) => item.horizontal === false)).toBe(true);
  for (const label of [h.start, h.end, h.percent]) {
    expect(items.some((item) => item.children === label)).toBe(true);
    expect(items.some((item) => item.accessibilityLabel === label)).toBe(true);
  }
  expect(items.find((item) => item.label === shortWeekday(7, 'pl'))).toMatchObject({ on: true });
});
