import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, LoyaltyProgram } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { loyaltyCount, loyaltyWords } from '../src/loyaltyWords';
import { LoyaltyScreen } from '../src/screens/LoyaltyScreen';
import { loyaltySections } from '../src/screens/useLoyaltyLoad';

function Container({ children }: { children: ReactNode }) {
  return children;
}
type Action = {
  accessibilityLabel?: string;
  accessibilityState?: { checked?: boolean };
  accessibilityValue?: { text: string };
  label?: string;
  a11yLabel?: string;
  onPress: () => void;
};
// Keep only mounted controls, so a previous salon cannot satisfy an assertion.
const actions = new Map<string, Action>();
function Control(props: Action) {
  useLayoutEffect(() => {
    const name = props.accessibilityLabel ?? props.a11yLabel ?? props.label;
    if (!name) return;
    actions.set(name, props);
    return () => {
      actions.delete(name);
    };
  }, [props]);
  return null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual('react-native-web')),
  View: Container,
  Text: () => null,
  BackHandler: { addEventListener: () => ({ remove: vi.fn() }) },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
vi.mock('../src/FormScrollView', () => ({ FormScrollView: Container }));
vi.mock('../src/ui', () => ({
  colors: {},
  Button: Control,
  Pressable: Control,
  Card: Container,
  Heading: () => null,
  ErrorText: () => null,
}));

const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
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
const l = t.loyalty;
const promos = loyaltyWords.ru.promos;
const disabled = { enabled: false, version: 1, earnRules: [] } as unknown as LoyaltyProgram;
const emptyTiers = { basis: 'visits', periodDays: 180, tiers: [] };
function setup() {
  const calls = {
    loyaltyProgram: vi.fn().mockResolvedValue(disabled),
    loyaltyTransactions: vi.fn().mockResolvedValue([]),
    services: vi.fn().mockResolvedValue([]),
    products: vi.fn().mockResolvedValue({ products: [] }),
    loyaltyTiers: vi.fn().mockResolvedValue(emptyTiers),
    loyaltyBonusRules: vi.fn().mockResolvedValue({ rules: [] }),
    staff: vi.fn().mockResolvedValue([]),
    saveLoyaltyProgram: vi.fn(),
  };
  const api = calls as unknown as BusinessApi;
  const salon = {
    orgId: 'a',
    locationId: 'loc',
    orgName: 'A',
    locationName: 'Salon',
    city: '',
    currency: 'PLN',
    role: 'owner' as const,
  };
  const show = (choice = salon) =>
    act(async () => {
      root.render(
        createElement(LoyaltyScreen, {
          api,
          salon: choice,
          t,
          locale: 'ru',
          timeZone: 'Europe/Warsaw',
          onBack: vi.fn(),
        }),
      );
    });
  return { calls, salon, show, sections: loyaltySections(api, salon) };
}

function expectDisabled() {
  expect(actions.get(l.off)?.accessibilityState?.checked).toBe(false);
  expect(actions.has(l.on)).toBe(false);
  expect(actions.has(l.rulesSave)).toBe(false);
}

it.each([
  ['loyaltyTiers', l.tiers, promos, 'tiers', 'active'],
  ['loyaltyBonusRules', promos, l.tiers, 'active', 'tiers'],
] as const)(
  'retries only incomplete %s and shows both zero counts while disabled',
  async (method, label, other, count, otherCount) => {
    const { calls, show } = setup();
    calls[method].mockResolvedValueOnce({});
    await show();
    expectDisabled();
    expect(actions.has(label)).toBe(false);
    expect(actions.get(other)?.accessibilityValue?.text).toBe(loyaltyCount('ru', otherCount, 0));
    const retry = t.day.refresh + ' · ' + label;
    await act(async () => actions.get(retry)!.onPress());
    expect(actions.has(retry)).toBe(false);
    expect(actions.get(label)?.accessibilityValue?.text).toBe(loyaltyCount('ru', count, 0));
    expectDisabled();
    for (const [name, call] of Object.entries(calls))
      expect(call, name).toHaveBeenCalledTimes(
        name === method ? 2 : name === 'saveLoyaltyProgram' ? 0 : 1,
      );
  },
);

it('discards a late enabled program after switching salons and reads it anew on return', async () => {
  const { calls, show, salon, sections } = setup();
  let finish!: (program: LoyaltyProgram) => void;
  calls.loyaltyProgram.mockReturnValueOnce(
    new Promise<LoyaltyProgram>((resolve) => {
      finish = resolve;
    }),
  );
  await show();
  const signal = calls.loyaltyProgram.mock.calls[0]![1] as AbortSignal;
  await show({ ...salon, orgId: 'b' });
  expect(signal.aborted).toBe(true);
  expectDisabled();
  await act(async () => finish({ ...disabled, enabled: true, version: 99 }));
  expectDisabled();
  expect(sections.program.fresh()).toBeNull();
  await show();
  expect(calls.loyaltyProgram.mock.calls.map(([org]) => org)).toEqual(['a', 'b', 'a']);
  expectDisabled();
});
