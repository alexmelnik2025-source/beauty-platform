import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi, type Location } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OfflineError } from '../src/network';
import { MessagesScreen, locationCache } from '../src/screens/MessagesScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, height: 568, scale: 2, fontScale: 2 }),
}));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: vi.fn(),
  useRef: vi.fn(),
  useEffect: vi.fn(),
  useCallback: (fn: unknown) => fn,
}));

const t = DICTIONARIES.pl;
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
const template = 'Ż'.repeat(500);
const saved = {
  id: salon.locationId,
  version: 3,
  reminderDaysBefore: 0,
  reminderHoursBefore: 0,
  waitlistHoldMinutes: 0,
  rebookReminderDays: 30,
  rebookReminderText: template,
  birthdayEnabled: false,
  winbackEnabled: false,
} as Location;

type Props = {
  children?: ReactNode;
  accessibilityLabel?: string;
  style?: object;
  disabled?: boolean;
  value?: unknown;
  label?: string;
  selectable?: boolean;
  numberOfLines?: number;
  onValueChange?: (value: boolean) => void;
  onPress?: () => void;
  kind?: string;
  form?: unknown;
};

function elements(node: ReactNode): React.ReactElement<Props>[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Props>(child) ? [child, ...elements(child.props.children)] : [],
  );
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  locationCache.clear(salon);
  vi.useRealTimers();
});

// Keep hook state between renders and rerun the preview effect when its retry counter changes.
function mount(component: () => ReactNode) {
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const effects: { deps?: readonly unknown[]; dispose?: () => void }[] = [];
  cleanups.push(() => effects.forEach((effect) => effect.dispose?.()));
  return () => {
    let i = 0,
      r = 0,
      e = 0;
    vi.mocked(useState).mockImplementation((initial?: unknown): [unknown, (v: unknown) => void] => {
      const index = i++;
      if (index === state.length) state.push(initial);
      return [
        state[index],
        (value) => {
          state[index] = typeof value === 'function' ? value(state[index]) : value;
        },
      ];
    });
    vi.mocked(useRef).mockImplementation(
      (initial: unknown) => (refs[r++] ??= { current: initial }),
    );
    vi.mocked(useEffect).mockImplementation((effect, deps) => {
      const index = e++;
      const previous = effects[index];
      if (
        deps &&
        previous?.deps?.length === deps.length &&
        deps.every((d, j) => Object.is(d, previous.deps?.[j]))
      )
        return;
      previous?.dispose?.();
      effects[index] = { deps, dispose: effect() || undefined };
    });
    return component();
  };
}

async function setup() {
  vi.useFakeTimers();
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'location').mockResolvedValue(saved);
  const write = vi.spyOn(api, 'updateLocation');
  const preview = vi.spyOn(api, 'notificationPreview');
  const onBack = vi.fn();
  const screen = mount(() => MessagesScreen({ api, t, salon, onBack }));
  const render = () => elements(screen()).map((el) => el.props);
  render();
  await vi.advanceTimersByTimeAsync(0);
  return { render, screen, write, preview };
}

it('retries disabling the last reminder once per double tap and keeps its template', async () => {
  const { render, write } = await setup();
  write.mockRejectedValueOnce(new OfflineError()).mockResolvedValueOnce({
    ...saved,
    version: 4,
    rebookReminderDays: 0,
  });
  const toggle = () => render().find((p) => p.accessibilityLabel === m.rebookOn)!;
  async function disable() {
    const change = toggle().onValueChange!;
    change(false);
    change(false);
    expect(toggle()).toMatchObject({ disabled: true, value: true });
    await vi.advanceTimersByTimeAsync(0);
  }
  await disable();
  expect(write).toHaveBeenCalledTimes(1);
  expect(toggle()).toMatchObject({ disabled: false, value: true });
  expect(render().some((p) => p.children === t.error.network)).toBe(true);
  await disable();
  expect(write.mock.calls).toEqual(Array(2).fill(['org', 'loc', 3, { rebookReminderDays: 0 }]));
  expect(render().some((p) => p.children === t.error.network)).toBe(false);
  const switches = render().filter((p) => p.onValueChange);
  expect(switches).toHaveLength(5);
  for (const control of switches) expect(control).toMatchObject({ value: false, disabled: false });
  toggle().onValueChange!(true);
  expect(render().some((p) => p.value === template)).toBe(true);
  expect(write).toHaveBeenCalledTimes(2);
});

it('stacks waitlist details at 320px and 200% and retries a blank preview without clipping the letter', async () => {
  const { render, screen, preview, write } = await setup();
  const hold = render().find((p) => p.accessibilityLabel === m.hold + ' — ' + m.everyone)!;
  expect(StyleSheet.flatten(hold.style)).toMatchObject({
    flexDirection: 'column',
    alignItems: 'stretch',
  });
  render().find((p) => p.accessibilityLabel?.startsWith(m.rebook + ' — '))!.onPress!();
  const letter = elements(screen()).find((el) => el.props.kind === 'rebook' && el.props.form)!;
  const Letter = letter.type as (props: Props) => ReactNode;
  const body = 'Welcome\n' + template.repeat(8);
  preview
    .mockResolvedValueOnce({ subject: 'Visit', text: '  ' })
    .mockResolvedValueOnce({ subject: 'Visit', text: body });
  const renderLetter = mount(() => Letter(letter.props));
  const view = () => elements(renderLetter()).map((el) => el.props);
  view();
  await vi.advanceTimersByTimeAsync(250);
  const retry = view().find((p) => p.label === t.retry)!.onPress!;
  retry();
  retry();
  view();
  await vi.advanceTimersByTimeAsync(250);
  expect(preview.mock.calls).toEqual(Array(2).fill(['org', 'loc', 'rebook', template]));
  const message = view().find((p) => p.selectable)!;
  expect(message.children).toBe(body);
  expect(message.numberOfLines).toBeUndefined();
  expect(view().some((p) => p.label === t.retry)).toBe(false);
  expect(write).not.toHaveBeenCalled();
});
