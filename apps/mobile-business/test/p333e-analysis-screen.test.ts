import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { analysisAmount } from '../src/analysis';
import { BusinessApi, type Locale, type MyAnalysis } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { AnalysisScreen } from '../src/screens/AnalysisScreen';

type Control = {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  numberOfLines?: number;
  allowFontScaling?: boolean;
  maxFontSizeMultiplier?: number;
  'aria-checked'?: boolean;
  label?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityState?: { checked: boolean };
  onPress?: () => void;
};
const controls = new Set<Control>();
function Control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return props.children;
}
function Text(props: Control) {
  Control(props);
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
vi.mock('../src/screens/MonthlyGoalSection', () => ({ MonthlyGoalSection: () => null }));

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
  vi.useRealTimers();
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
  own: false,
  goal: { amountGrosze: null, version: 0 },
  current: { ...previous, from: '2026-12-01', to: '2026-12-10' },
  previous,
  previousToDate: { ...previous, to: '2026-11-10' },
  returning: [
    { months: 3, clients: 0, returned: 0, percent: null },
    { months: 6, clients: 10, returned: 8, percent: 80 },
  ],
};
const t = DICTIONARIES.ru;
function setup(locale: Locale = 'ru') {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'myAnalysis');
  const open = () =>
    act(async () =>
      root.render(
        createElement(AnalysisScreen, {
          api,
          locale,
          t: DICTIONARIES[locale],
          back: 'Back',
          onBack: vi.fn(),
          person: { id: 'anna', name: 'Anna' },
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
  return { read, open };
}
const texts = () =>
  [...controls].map(({ children }) => (Array.isArray(children) ? children.join('') : children));
const radio = (label: string) =>
  [...controls].find((c) => c.accessibilityRole === 'radio' && c.accessibilityLabel === label)!;

function pendingReport() {
  let resolve!: (value: MyAnalysis) => void;
  const promise = new Promise<MyAnalysis>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it('keeps the selected period when a timed-out request finishes after retry', async () => {
  vi.useFakeTimers();
  const late = pendingReport();
  const retry = pendingReport();
  const { read, open } = setup();
  read.mockReturnValueOnce(late.promise).mockReturnValueOnce(retry.promise);
  await open();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000);
  });
  expect(texts()).toContain(t.error.network);
  const press = [...controls].find((c) => c.label === t.retry)!.onPress!;
  await act(async () => {
    press();
    press();
  });
  expect([...controls].some((c) => c.label === t.loading)).toBe(true);
  expect(texts()).not.toContain(t.error.network);
  await act(async () => retry.resolve(report));
  expect(texts()).toContain(t.analysis.empty);
  expect(texts()).toContain(t.analysis.fewData);
  expect(texts()).not.toContain('0%');
  const { three, six } = t.analysis.within;
  await act(async () => radio(six).onPress!());
  expect(texts()).toContain('80%');
  await act(async () => late.resolve({ ...report, returning: [] }));
  expect(texts()).toContain('80%');
  expect(texts()).not.toContain(t.analysis.fewData);
  expect(radio(six)).toMatchObject({ accessibilityState: { checked: true }, 'aria-checked': true });
  expect(radio(three)).toMatchObject({
    accessibilityState: { checked: false },
    'aria-checked': false,
  });
  expect(read).toHaveBeenCalledTimes(2);
});

it('cancels a pending retry on exit and ignores its late success on reopening', async () => {
  const late = pendingReport();
  const { read, open } = setup();
  read
    .mockResolvedValueOnce({ ...report, previousToDate: null! })
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ ...report, returning: report.returning.slice(1) });
  await open();
  expect(texts()).toContain(t.error.network);
  expect(texts()).not.toContain(t.analysis.empty);
  await act(async () => [...controls].find((c) => c.label === t.retry)!.onPress!());
  const signal = read.mock.calls[1]![3];
  expect(signal?.aborted).toBe(false);
  await act(async () => root.render(null));
  expect(signal?.aborted).toBe(true);
  await open();
  await act(async () => late.resolve(report));
  expect(texts()).toContain('80%');
  expect(radio(t.analysis.within.three)).toBeUndefined();
});

it.each(['pl', 'uk', 'ru', 'en'] as const)(
  'allows wrapping and 200%% text in the %s report',
  async (locale) => {
    const { read, open } = setup(locale);
    const totalGrosze = 99999999;
    read.mockResolvedValue({
      ...report,
      current: { ...report.current, servicesGrosze: totalGrosze, totalGrosze },
    });
    await open();
    const w = DICTIONARIES[locale].analysis;
    const amount = analysisAmount(totalGrosze, report.currency, locale);
    const row = [...controls].find((c) => c.accessibilityLabel === w.services + ' · ' + amount)!;
    const group = [...controls].find((c) => c.accessibilityRole === 'radiogroup')!;
    expect(group.accessibilityLabel).toBe(w.returning);
    for (const item of [row, group]) expect(StyleSheet.flatten(item.style)?.flexWrap).toBe('wrap');
    for (const label of [w.within.three, w.within.six]) {
      const style = StyleSheet.flatten(radio(label).style)!;
      expect(style.height).toBeUndefined();
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
      expect(style.flexBasis).toBeLessThanOrEqual(320 - 2 * 16 - 2 * 16 - 2 * 4);
      expect(texts()).toContain(label);
    }
    for (const item of controls) {
      if (typeof item.children !== 'string') continue;
      expect(item.allowFontScaling).not.toBe(false);
      expect(item.maxFontSizeMultiplier || 2).toBeGreaterThanOrEqual(2);
      expect(item.numberOfLines || 0).toBe(0);
    }
  },
);
