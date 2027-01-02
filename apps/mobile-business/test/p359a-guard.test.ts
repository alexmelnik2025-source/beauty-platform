import { guardForm, guardRulesToSave, ruleLines } from '../src/guard';
import { StyleSheet } from 'react-native';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BusinessApi, type CancellationGuard } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { GuardScreen } from '../src/screens/GuardScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => void;
  numberOfLines?: number;
  role?: string;
  accessibilityLiveRegion?: string;
  'aria-checked'?: boolean;
  style?: (state: { pressed: boolean }) => object;
};
const controls = new Set<Control>();
function ControlStub(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return React.Children.toArray(props.children).filter(React.isValidElement);
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  View: ControlStub,
  Text: ControlStub,
  Pressable: ControlStub,
  TextInput: ControlStub,
  ActivityIndicator: () => null,
  FlatList: ({
    ListHeaderComponent,
    ListEmptyComponent,
  }: {
    ListHeaderComponent: ReactNode;
    ListEmptyComponent: ReactNode;
  }) => createElement(React.Fragment, null, ListHeaderComponent, ListEmptyComponent),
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

const t = DICTIONARIES.ru;
const g = t.guard;
const settings: CancellationGuard = {
  enabled: false,
  maxChanges: null,
  windowHours: 720,
  lateCancelMinutes: null,
  maxNoShows: null,
  action: 'approval',
  version: 3,
};
const byLabel = (label: string) => [...controls].find((c) => c.accessibilityLabel === label);
const byText = (text: string) => [...controls].find((c) => c.children === text);
const press = (label: string) =>
  act(async () => {
    byLabel(label)!.onPress!();
  });

function setup(initial = settings) {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'guardSettings').mockResolvedValue(initial);
  const clients = vi.spyOn(api, 'guardedClients').mockResolvedValue({
    enabled: initial.enabled,
    action: initial.action,
    currency: 'PLN',
    items: [],
  });
  const save = vi
    .spyOn(api, 'saveGuardSettings')
    .mockImplementation(async (_, __, next) => ({ ...next, version: initial.version + 1 }));
  const salon = {
    orgId: 'org',
    orgName: 'Studio',
    locationId: 'loc',
    locationName: 'Studio',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner' as const,
  };
  const mount = () =>
    act(async () =>
      root.render(createElement(GuardScreen, { api, salon, t, locale: 'ru', onBack: vi.fn() })),
    );
  return { mount, read, clients, save };
}

it('uses the same default period for the summary, editor and next save when hours are missing', () => {
  const partial = {
    ...settings,
    maxChanges: 4,
    windowHours: undefined,
  } as unknown as CancellationGuard;
  expect(ruleLines(partial, t)).toEqual([fill(g.ruleChangesDays, { n: '4', period: '30' })]);
  const form = guardForm(partial);
  expect(form.windowDays).toBe('30');
  expect(guardRulesToSave(partial, { ...form, changes: '5' })).toEqual({
    ok: true,
    save: { ...settings, maxChanges: 5 },
  });
});

it('announces an empty disabled list and blocks activation until the first rule is saved', async () => {
  const { mount, save } = setup();
  await mount();
  expect(byText(g.offList)).toMatchObject({ role: 'status', accessibilityLiveRegion: 'polite' });
  expect(byText(g.none)).toBeUndefined();
  await press(g.turnOn);
  expect(byText(g.needRule)).toBeDefined();
  expect(save).not.toHaveBeenCalled();
  await press(g.rulesChange);
  await press(g.noShowsOn);
  await press(g.rulesSave);
  await press(g.turnOn);
  expect(save.mock.calls.map((call) => call[2])).toEqual([
    { ...settings, maxNoShows: 2 },
    { ...settings, maxNoShows: 2, version: 4, enabled: true },
  ]);
  expect(byText(g.none)).toMatchObject({ role: 'status', accessibilityLiveRegion: 'polite' });
  expect(byText(g.offList)).toBeUndefined();
});

it('keeps the selected action after an incomplete save and retries the same version', async () => {
  const { mount, save, clients } = setup();
  const next = { ...settings, action: 'phone_only' as const };
  save.mockResolvedValueOnce({ ...next, version: undefined } as unknown as CancellationGuard);
  await mount();
  await press(g.rulesChange);
  await press(g.actions.phone_only);
  await press(g.rulesSave);
  expect(byText(g.rulesSaved)).toBeUndefined();
  expect(byLabel(g.actions.phone_only)?.['aria-checked']).toBe(true);
  expect(clients).toHaveBeenCalledOnce();
  await press(g.rulesSave);
  expect(save.mock.calls.map((call) => call[2])).toEqual([next, next]);
  expect(byText(g.rulesSaved)).toBeDefined();
  expect(clients).toHaveBeenCalledTimes(2);
});

it('does not refresh or cache a switch response that arrives after leaving the screen', async () => {
  const initial = { ...settings, maxNoShows: 2 };
  const { mount, read, clients, save } = setup(initial);
  let finish!: (value: CancellationGuard) => void;
  save.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await mount();
  await press(g.turnOn);
  expect(save).toHaveBeenCalledOnce();
  await act(async () => root.render(null));
  await act(async () => finish({ ...initial, enabled: true, version: 4 }));
  expect(clients).toHaveBeenCalledOnce();
  await mount();
  expect(read).toHaveBeenCalledOnce();
  expect(byLabel(g.turnOn)).toBeDefined();
  expect(byLabel(g.turnOff)).toBeUndefined();
});

it('allows action labels to wrap within the card at 320px and 200% font scale', async () => {
  const { mount } = setup();
  await mount();
  await press(g.rulesChange);
  for (const label of Object.values(g.actions)) {
    const radio = byLabel(label);
    expect(radio?.role).toBe('radio');
    expect(StyleSheet.flatten(radio?.style?.({ pressed: false }))).toMatchObject({
      maxWidth: '100%',
      minHeight: 44,
    });
    const text = byText(label);
    expect(text).toBeDefined();
    expect(text?.numberOfLines).toBeUndefined();
  }
});
