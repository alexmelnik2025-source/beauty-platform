import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { OfflineError } from '../src/network';
import { locationCache, MessagesScreen } from '../src/screens/MessagesScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 568, fontScale: 2, scale: 2 }),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useRef: vi.fn(),
  useEffect: vi.fn(),
  useCallback: (fn: unknown) => fn,
}));

const t = DICTIONARIES.ru;
const m = t.messages;
const salon = {
  orgId: 'org',
  locationId: 'loc',
  orgName: 'Org',
  locationName: 'Salon',
  city: '',
  currency: 'PLN',
  role: 'owner' as const,
};
const empty = {
  id: salon.locationId,
  version: 7,
  reminderDaysBefore: 0,
  reminderHoursBefore: 0,
  waitlistHoldMinutes: 0,
  rebookReminderDays: 0,
  rebookReminderText: null,
} as Location;
const text = 'Visit again\n'.repeat(41) + 'Welcome!';
const patch = { rebookReminderDays: 30, rebookReminderText: text };
const confirmed = { ...empty, ...patch, version: 8 };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

type Control = {
  children?: ReactNode;
  label?: string;
  role?: string;
  nativeID?: string;
  accessibilityLabel?: string;
  multiline?: boolean;
  onPress?: () => void;
  onValueChange?: (enabled: boolean) => void;
  onChangeText?: (value: string) => void;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child) ? [child.props, ...controls(child.props.children)] : [],
  );
}

afterEach(() => {
  locationCache.clear(salon);
  vi.restoreAllMocks();
});

async function editor() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'location').mockResolvedValue(empty);
  const write = vi.spyOn(api, 'updateLocation').mockResolvedValue(confirmed);
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const cleanups: (() => void)[] = [];
  const updates = vi.fn();
  let i = 0,
    r = 0,
    mounted = false;
  vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
    const index = i++;
    if (index === state.length) state.push(initial);
    return [
      state[index],
      (value) => {
        updates(value);
        state[index] = typeof value === 'function' ? value(state[index]) : value;
      },
    ];
  });
  vi.mocked(useRef).mockImplementation((initial: unknown) => (refs[r++] ??= { current: initial }));
  vi.mocked(useEffect).mockImplementation((effect) => {
    if (mounted) return;
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  });
  const onBack = vi.fn();
  function render() {
    i = r = 0;
    const tree = MessagesScreen({ api, salon, t, onBack });
    mounted = true;
    return controls(tree);
  }
  function unmount() {
    cleanups.splice(0).forEach((cleanup) => cleanup());
    updates.mockClear();
  }
  render();
  await flush();
  const row = () => render().find((c) => c.accessibilityLabel?.startsWith(m.rebook + ' — '))!;
  const toggle = () =>
    render().find((c) => c.accessibilityLabel === m.rebookText && c.onValueChange)!;
  const input = () => render().find((c) => c.multiline)!;
  const save = () => render().find((c) => c.label === m.save)!;
  row().onPress!();
  toggle().onValueChange!(true);
  return { render, row, input, save, write, unmount, updates };
}

it('links empty and oversized custom reminders to the field error at 320px and 200% font size', async () => {
  const { render, row, input, save, write } = await editor();
  expect(row()).toMatchObject({
    accessibilityLabel: m.rebook + ' — ' + m.reminderNone,
    accessibilityState: { expanded: true },
  });
  expect(input()).toMatchObject({
    value: '',
    accessibilityLabel: m.rebookText,
    scrollEnabled: false,
  });
  expect(text).toHaveLength(500);
  for (const [value, hint] of [
    ['  \n ', fill(t.salon.missing, { list: m.rebook })],
    [text + '!', m.badText],
  ] as const) {
    input().onChangeText!(value);
    save().onPress!();
    expect(input()).toMatchObject({
      value,
      'aria-invalid': true,
      'aria-describedby': 'rebook-text-error',
      accessibilityHint: hint,
    });
    expect(render().some((c) => c.nativeID === 'rebook-text-error')).toBe(true);
    expect(write).not.toHaveBeenCalled();
  }
  input().onChangeText!(text);
  expect(input()).toMatchObject({
    value: text,
    'aria-invalid': false,
    accessibilityHint: undefined,
  });
  expect(render().some((c) => c.nativeID === 'rebook-text-error')).toBe(false);
});

it('preserves the full draft on failure and submits once per double tap, including retry', async () => {
  const { render, input, save, write, row } = await editor();
  write.mockRejectedValueOnce(new OfflineError());
  input().onChangeText!(text);
  async function doubleTap() {
    const press = save().onPress!;
    press();
    press();
    expect(save()).toMatchObject({ busy: true });
    await flush();
  }
  await doubleTap();
  expect(write).toHaveBeenCalledTimes(1);
  expect(render().some((c) => c.children === t.error.network)).toBe(true);
  expect(save()).toMatchObject({ busy: false });
  expect(input()).toMatchObject({ value: text });
  await doubleTap();
  expect(write.mock.calls).toEqual(Array(2).fill(['org', 'loc', 7, patch]));
  expect(render()).toContainEqual(expect.objectContaining({ role: 'status', children: m.saved }));
  expect(save()).toBeUndefined();
  row().onPress!();
  expect(input()).toMatchObject({ value: text });
});

it.each(['success', 'failure', 'incomplete'])(
  'ignores a late %s after leaving during save',
  async (outcome) => {
    const { input, save, write, unmount, updates } = await editor();
    let finish!: () => void;
    write.mockReturnValueOnce(
      new Promise<Location>((resolve, reject) => {
        finish = () => {
          if (outcome === 'failure') reject(new OfflineError());
          else resolve(outcome === 'success' ? confirmed : ({ version: 8 } as Location));
        };
      }),
    );
    input().onChangeText!(text);
    save().onPress!();
    await flush();
    expect(write).toHaveBeenCalledWith('org', 'loc', 7, patch);
    unmount();
    finish();
    await flush();
    expect(updates).not.toHaveBeenCalled();
  },
);
