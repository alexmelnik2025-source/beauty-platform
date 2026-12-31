import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { returningText } from '../src/analysis';
import { ApiError, BusinessApi, type MyAnalysis } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { AnalysisScreen } from '../src/screens/AnalysisScreen';

type Control = {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
  accessibilityLiveRegion?: string;
  live?: boolean;
  label?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityState?: { checked: boolean };
  onPress?: () => void;
};
const LiveRegion = React.createContext(false);
const controls = new Set<Control>();
function Control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return props.accessibilityLiveRegion === 'polite'
    ? createElement(LiveRegion.Provider, { value: true }, props.children)
    : props.children;
}
function Text(props: Control) {
  const live = React.useContext(LiveRegion);
  Control({ ...props, live });
  return null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  View: Control,
  Text,
}));
vi.mock('../src/ui', async () => ({
  ...(await vi.importActual<object>('../src/ui')),
  Heading: Text,
  ErrorText: Text,
  Button: Control,
  Pressable: Control,
  LoadingCards: Control,
}));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: Control }));
vi.mock('../src/formFields', () => ({ FormField: () => null }));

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

const previous = {
  from: '2026-11-01',
  to: '2026-11-30',
  servicesGrosze: 0,
  productsGrosze: 0,
  tipsGrosze: 0,
  totalGrosze: 0,
};
const report: MyAnalysis = {
  today: '2026-12-10',
  currency: 'PLN',
  staffName: 'Anna',
  own: true,
  goal: { amountGrosze: 50000, version: 0 },
  current: { ...previous, from: '2026-12-01', to: '2026-12-10' },
  previous,
  previousToDate: { ...previous, to: '2026-11-10' },
  returning: [
    { months: 3, clients: 0, returned: 0, percent: null },
    { months: 6, clients: 10, returned: 8, percent: 80 },
  ],
};
const t = DICTIONARIES.ru;
const w = t.analysis;
const { three, six } = w.within;

function control(label: string) {
  const match = [...controls].find((c) => (c.accessibilityLabel ?? c.label) === label);
  if (!match) throw new Error(`Missing control: ${label}`);
  return match;
}
function hasText(text: string) {
  return [...controls].some((c) => c.children === text);
}

// A goal conflict reloads the full report while its period controls remain available.
async function startReload() {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  let finish!: (data: MyAnalysis) => void;
  const pending = new Promise<MyAnalysis>((resolve) => {
    finish = resolve;
  });
  const read = vi
    .spyOn(api, 'myAnalysis')
    .mockResolvedValueOnce(report)
    .mockReturnValueOnce(pending);
  const write = vi
    .spyOn(api, 'setMonthlyGoal')
    .mockRejectedValue(new ApiError(409, 'Conflict', 'VERSION_CONFLICT'));
  await act(async () =>
    root.render(
      createElement(AnalysisScreen, {
        api,
        locale: 'ru',
        t,
        back: 'Back',
        onBack: vi.fn(),
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: 'loc',
          locationName: 'Salon',
          role: 'owner',
          city: 'Warsaw',
          currency: 'PLN',
        },
      }),
    ),
  );
  await act(async () => control(w.goal.edit).onPress!());
  const remove = control(w.goal.remove).onPress!;
  await act(async () => {
    remove();
    remove();
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => control(six).onPress!());
  expect(hasText(share(80))).toBe(true);
  return {
    read,
    finish: (changes: Partial<MyAnalysis>) =>
      act(async () => finish({ ...report, goal: { amountGrosze: null, version: 1 }, ...changes })),
  };
}

const share = (percent: number) => returningText(percent, 6, w, 'ru', 'own');
const updated: MyAnalysis['returning'] = [
  { months: 3, clients: 4, returned: 1, percent: 25 },
  { months: 6, clients: 4, returned: 4, percent: 100 },
];

it('announces the refreshed six-month result at 200% text after switching during reload', async () => {
  const { read, finish } = await startReload();
  await finish({ returning: updated });
  expect(read).toHaveBeenCalledTimes(2);
  expect(control(three).accessibilityState?.checked).toBe(false);
  expect(control(six).accessibilityState?.checked).toBe(true);
  expect(hasText(w.goal.conflict)).toBe(true);
  expect(hasText(share(80))).toBe(false);
  for (const value of ['100%', share(100)]) {
    const item = [...controls].find(
      (c) => c.live && (Array.isArray(c.children) ? c.children.join('') : c.children) === value,
    );
    if (!item) throw new Error(`Missing live text: ${value}`);
    expect(item.allowFontScaling).not.toBe(false);
    expect(item.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(2);
    expect(item.numberOfLines || 0).toBe(0);
    const style = StyleSheet.flatten(item.style);
    expect(style?.height).toBeUndefined();
    expect(style?.maxHeight).toBeUndefined();
  }
});

it('clears the old share and period controls when a reload has no retention data', async () => {
  const { finish } = await startReload();
  await finish({ returning: [] });
  expect(hasText(w.fewData)).toBe(true);
  expect(hasText(share(80))).toBe(false);
  expect(
    [...controls].some(
      (c) => c.accessibilityRole === 'radio' || c.accessibilityRole === 'radiogroup',
    ),
  ).toBe(false);
});

it('keeps the previous report and selected period when the second row lacks a percentage', async () => {
  const { finish } = await startReload();
  await finish({ returning: [updated[0]!, { ...updated[1]!, percent: undefined! }] });
  expect(hasText(t.error.network)).toBe(true);
  expect(hasText(w.goal.conflict)).toBe(false);
  expect(control(six).accessibilityState?.checked).toBe(true);
  expect(hasText(share(80))).toBe(true);
  await act(async () => control(three).onPress!());
  expect(hasText(w.fewData)).toBe(true);
});
