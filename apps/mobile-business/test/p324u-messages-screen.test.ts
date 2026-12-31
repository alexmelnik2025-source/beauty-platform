import { Children, isValidElement, useEffect, useRef, useState, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type Location } from '../src/api';
import { FormScrollView } from '../src/FormScrollView';
import { DICTIONARIES } from '../src/i18n';
import { OfflineError } from '../src/network';
import { MessagesScreen, readMessagePreview } from '../src/screens/MessagesScreen';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Platform: {
    OS: 'ios',
    select: (choices: Record<string, unknown>) => choices.ios ?? choices.native ?? choices.default,
  },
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

const saved = {
  id: 'loc',
  version: 1,
  reminderDaysBefore: 0,
  reminderHoursBefore: 0,
  waitlistHoldMinutes: 0,
  rebookReminderDays: 0,
  rebookReminderText: null,
  winbackEnabled: false,
  birthdayEnabled: false,
} as Location;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
type Control = {
  children?: ReactNode;
  label?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  value?: unknown;
  onChangeText?: (s: string) => void;
  onPress?: () => void;
  multiline?: boolean;
  scrollEnabled?: boolean;
  scrollForm?: boolean;
  behavior?: string;
};
function controls(node: ReactNode): Control[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Control>(child)
      ? [
          { ...child.props, scrollForm: child.type === FormScrollView },
          ...controls(child.props.children),
        ]
      : [],
  );
}

async function setup(response: unknown = saved, t = DICTIONARIES.pl) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi
    .spyOn(api, 'location')
    .mockResolvedValueOnce(response as Location)
    .mockResolvedValue(saved);
  const write = vi.spyOn(api, 'updateLocation');
  const salon = {
    orgId: 'org',
    locationId: 'loc',
    orgName: 'Org',
    locationName: 'Salon',
    city: '',
    currency: 'PLN',
    role: 'owner' as const,
  };
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  let i = 0,
    r = 0,
    mounted = false;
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
  vi.mocked(useRef).mockImplementation((initial: unknown) => (refs[r++] ??= { current: initial }));
  vi.mocked(useEffect).mockImplementation((effect) => {
    if (!mounted) effect();
  });
  function render() {
    i = r = 0;
    const tree = MessagesScreen({ api, t, salon, onBack: vi.fn() });
    mounted = true;
    return controls(tree);
  }
  render();
  await flush();
  const button = (label: string) => render().find((c) => c.label === label)?.onPress;
  const input = () => render().find((c) => c.multiline)!;
  return { render, read, write, button, input };
}

it.each([[], {}, { ...saved, version: undefined }, { ...saved, winbackText: 42 }])(
  'retries an invalid salon response %# without reusing it',
  async (response) => {
    const { button, render, read } = await setup(response);
    expect(render().some((c) => c.onPress && c.accessibilityLabel)).toBe(false);
    button(DICTIONARIES.pl.retry)!();
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
    expect(button(DICTIONARIES.pl.retry)).toBeUndefined();
    expect(render().some((c) => c.accessibilityLabel === DICTIONARIES.pl.messages.winback)).toBe(
      true,
    );
  },
);

it.each(Object.keys(DICTIONARIES) as (keyof typeof DICTIONARIES)[])(
  'keeps disabled reminders editable at 320px and 200%% in %s',
  async (locale) => {
    const t = DICTIONARIES[locale];
    const { render, input, button, write } = await setup(saved, t);
    const m = t.messages;
    const rows = render().filter((c) => c.accessibilityLabel?.endsWith(' — ' + m.reminderNone));
    expect(rows).toHaveLength(5);
    rows.find((c) => c.accessibilityLabel === m.winback + ' — ' + m.reminderNone)!.onPress!();
    expect(render().some((c) => c.behavior === 'padding')).toBe(true);
    const sheet = render().filter((c) => c.scrollForm);
    expect(sheet).toHaveLength(2);
    expect(input()).toMatchObject({ accessibilityLabel: m.winbackText, scrollEnabled: false });
    const long = 'Ж'.repeat(501);
    input().onChangeText!(long);
    button(m.save)!();
    expect(write).not.toHaveBeenCalled();
    expect(input()).toMatchObject({ value: long, accessibilityHint: m.badText });
  },
);

it.each([new OfflineError(), [], { version: 2 }])(
  'keeps 500 characters for one retry after a failed write %#',
  async (failure) => {
    const t = DICTIONARIES.pl;
    const { render, write, input, button } = await setup();
    const text = 'a'.repeat(500);
    const changes = { winbackEnabled: true, winbackText: text };
    if (failure instanceof Error) write.mockRejectedValueOnce(failure);
    else write.mockResolvedValueOnce(failure as unknown as Location);
    write.mockResolvedValueOnce({ ...saved, ...changes, version: 2 });
    render().find(
      (c) => c.accessibilityLabel === t.messages.winback + ' — ' + t.messages.reminderNone,
    )!.onPress!();
    input().onChangeText!(text);
    const save = button(t.messages.save)!;
    save();
    save();
    await flush();
    expect(write).toHaveBeenCalledTimes(1);
    expect(input()?.value).toBe(text);
    button(t.messages.save)!();
    await flush();
    expect(write.mock.calls).toEqual(Array(2).fill(['org', 'loc', 1, changes]));
    expect(render().some((c) => c.children === t.messages.saved)).toBe(true);
  },
);

it.each([
  { subject: ' ', text: 'Body' },
  { subject: 'Subject', text: '\n' },
])('rejects a blank preview %#', async (preview) => {
  await expect(
    readMessagePreview(Promise.resolve(preview), new AbortController().signal),
  ).rejects.toBeInstanceOf(ApiError);
});
