import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError, BusinessApi, type CancellationGuard } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { GuardScreen } from '../src/screens/GuardScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  onPress?: () => void;
  numberOfLines?: number;
  role?: string;
  'aria-checked'?: boolean;
  style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
  value?: string;
  onChangeText?: (value: string) => void;
};
function styleOf(control?: Control) {
  const style = control?.style;
  return StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style);
}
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
const toggles = [g.changesOn, g.lateOn, g.noShowsOn];
const fields = [g.changes, g.windowDays, g.lateMinutes, g.noShows];
const byLabel = (label: string) => [...controls].find((c) => c.accessibilityLabel === label);
const byText = (text: string) =>
  [...controls].find((c) => React.Children.toArray(c.children).join('') === text);
const press = (label: string) =>
  act(async () => {
    byLabel(label)!.onPress!();
  });
const change = (label: string, value: string) => act(() => byLabel(label)!.onChangeText!(value));

async function openRules(locationId: string, enabled = true) {
  const initial: CancellationGuard = {
    enabled,
    maxChanges: 3,
    windowHours: 720,
    lateCancelMinutes: 120,
    maxNoShows: 2,
    action: 'approval',
    version: 7,
  };
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'guardSettings').mockResolvedValue(initial);
  const clients = vi.spyOn(api, 'guardedClients').mockResolvedValue({
    enabled,
    action: initial.action,
    currency: 'PLN',
    items: [],
  });
  const save = vi.spyOn(api, 'saveGuardSettings').mockImplementation(async (_, __, next) => ({
    ...next,
    version: next.version + 1,
  }));
  const salon = {
    orgId: 'org',
    orgName: 'Studio',
    locationId,
    locationName: 'Studio',
    city: 'Warsaw',
    currency: 'PLN',
    role: 'owner' as const,
  };
  await act(async () =>
    root.render(createElement(GuardScreen, { api, salon, t, locale: 'ru', onBack: vi.fn() })),
  );
  await press(g.rulesChange);
  return { initial, clients, save };
}

it.each([true, false])(
  'removes all rules only when protection is off (enabled=%s)',
  async (enabled) => {
    const { initial, save } = await openRules(String(enabled), enabled);
    for (const toggle of toggles) {
      await press(toggle);
      expect(byLabel(toggle)).toMatchObject({ role: 'checkbox', 'aria-checked': false });
    }
    for (const label of fields) expect(byLabel(label)).toBeUndefined();
    await press(g.rulesSave);
    if (enabled) {
      expect(save).not.toHaveBeenCalled();
      expect(byText(`! ${g.problem.needRule}`)).toMatchObject({ role: 'alert' });
      await press(g.lateOn);
      expect(byText(`! ${g.problem.needRule}`)).toBeUndefined();
      await press(g.rulesSave);
    }
    expect(save.mock.calls.map((call) => call[2])).toEqual([
      {
        ...initial,
        maxChanges: null,
        maxNoShows: null,
        lateCancelMinutes: enabled ? 120 : null,
      },
    ]);
    expect(byText(g.rulesSaved)).toBeDefined();
  },
);

it.each([
  [1, 1, 1, 1],
  [50, 365, 10080, 20],
])(
  'retries unchanged limits (%i changes, %i days, %i minutes, %i misses) after a server failure',
  async (maxChanges, days, lateCancelMinutes, maxNoShows) => {
    const { initial, clients, save } = await openRules('limits-' + days);
    save.mockRejectedValueOnce(new ApiError(503, 'Unavailable'));
    const values = [maxChanges, days, lateCancelMinutes, maxNoShows].map(String);
    fields.forEach((label, index) => change(label, values[index]!));
    const expected = {
      ...initial,
      maxChanges,
      windowHours: days * 24,
      lateCancelMinutes,
      maxNoShows,
    };
    await press(g.rulesSave);
    expect(byText(t.error.generic)).toMatchObject({ role: 'alert' });
    expect(byText(g.rulesSaved)).toBeUndefined();
    expect(clients).toHaveBeenCalledOnce();
    expect(fields.map((label) => byLabel(label)?.value)).toEqual(values);
    await press(g.rulesSave);
    expect(save.mock.calls.map((call) => call[2])).toEqual([expected, expected]);
    expect(clients).toHaveBeenCalledTimes(2);
    expect(byText(t.error.generic)).toBeUndefined();
    expect(byText(g.rulesSaved)).toBeDefined();
    await press(g.rulesChange);
    expect(fields.map((label) => byLabel(label)?.value)).toEqual(values);
  },
);

it('keeps toggle captions flexible and inputs tall enough at 320px with 200% text', async () => {
  await openRules('narrow');
  for (const label of toggles) {
    const caption = byText(label);
    expect(styleOf(caption)).toMatchObject({ flexShrink: 1 });
    expect(caption?.numberOfLines).toBeUndefined();
    expect(styleOf(byLabel(label))?.minHeight).toBeGreaterThanOrEqual(44);
  }
  for (const label of fields) {
    const style = styleOf(byLabel(label));
    expect(style?.minHeight).toBeGreaterThanOrEqual(44);
    expect(style?.height).toBeUndefined();
  }
});
