import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { analysisAmount } from '../src/analysis';
import { BusinessApi, type Locale, type MyAnalysis } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { OfflineError } from '../src/network';
import { AnalysisScreen } from '../src/screens/AnalysisScreen';

type Control = {
  children?: ReactNode;
  label?: string;
  accessibilityRole?: string;
  accessibilityLabel?: string;
  accessibilityState?: { checked: boolean };
  onPress?: () => void;
};
const controls = new Set<Control>();
const committed: string[] = [];
function Control(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    if (typeof props.children === 'string') committed.push(props.children);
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
  committed.length = 0;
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
    { months: 3, clients: 10, returned: 0, percent: 0 },
    { months: 6, clients: 10, returned: 8, percent: 80 },
  ],
};
const t = DICTIONARIES.ru;
function setup(locale: Locale = 'ru') {
  const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi.spyOn(api, 'myAnalysis');
  const open = (id = 'Anna') =>
    act(async () =>
      root.render(
        createElement(AnalysisScreen, {
          api,
          locale,
          t: DICTIONARIES[locale],
          back: 'Back',
          onBack: vi.fn(),
          person: { id, name: id },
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

it('shows empty months without inventing a returning percentage or period', async () => {
  const { read, open } = setup();
  read.mockResolvedValue({ ...report, returning: [] });
  await open();
  expect(texts()).toContain(t.analysis.empty);
  expect(texts()).toContain(t.analysis.fewData);
  expect([...controls].some((c) => c.accessibilityRole === 'radiogroup')).toBe(false);
});

it('switches locally between zero and a positive share and marks only the active period', async () => {
  const { read, open } = setup();
  read.mockResolvedValue(report);
  await open();
  const { three, six } = t.analysis.within;
  expect(texts()).toContain('0%');
  await act(async () => radio(six).onPress!());
  expect(radio(six).accessibilityState?.checked).toBe(true);
  expect(radio(three).accessibilityState?.checked).toBe(false);
  expect(texts()).toContain('80%');
  expect(texts()).not.toContain('0%');
  await act(async () => radio(three).onPress!());
  expect(texts()).toContain('0%');
  expect(read).toHaveBeenCalledTimes(1);
});

it('never commits the previous report under another name, even before passive effects', async () => {
  const { read, open } = setup();
  read.mockResolvedValueOnce(report).mockReturnValueOnce(new Promise(() => {}));
  await open();
  expect(texts()).toContain(t.analysis.empty);
  committed.length = 0;
  await open('Eva');
  expect(committed).toContain('Eva');
  expect(committed).not.toContain(t.analysis.empty);
});

it('ignores a late response after changing specialist and selecting six months', async () => {
  const { read, open } = setup();
  let resolve!: (value: MyAnalysis) => void;
  read
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce(report);
  await open('Eva');
  await open();
  expect(read.mock.calls[0]![3]?.aborted).toBe(true);
  await act(async () => radio(t.analysis.within.six).onPress!());
  await act(async () => resolve({ ...report, returning: [] }));
  expect(texts()).toContain('80%');
  expect(texts()).not.toContain(t.analysis.fewData);
});

it.each(['offline', 'timeout'])(
  'recovers after %s with a single double-tap retry',
  async (failure) => {
    vi.useFakeTimers();
    const { read, open } = setup();
    if (failure === 'offline') read.mockRejectedValueOnce(new OfflineError());
    else read.mockReturnValueOnce(new Promise(() => {}));
    read.mockResolvedValueOnce({ ...report, returning: report.returning.slice(1) });
    await open();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(texts()).toContain(t.error.network);
    const retry = [...controls].find((c) => c.label === t.retry)!.onPress!;
    await act(async () => {
      retry();
      retry();
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(texts()).not.toContain(t.error.network);
    expect(texts()).toContain('80%');
    expect(radio(t.analysis.within.six).accessibilityState?.checked).toBe(true);
  },
);

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'allows large totals to wrap without adding breaks to the spoken %s amount',
  async (locale) => {
    const { read, open } = setup(locale);
    const totalGrosze = 99999999;
    read.mockResolvedValue({
      ...report,
      current: { ...report.current, totalGrosze, servicesGrosze: totalGrosze },
    });
    await open();
    const amount = analysisAmount(totalGrosze, report.currency, locale);
    const total = [...controls].find((c) => c.accessibilityLabel === amount);
    expect(total?.children).toContain('\u200b');
    expect(amount).not.toContain('\u200b');
  },
);
