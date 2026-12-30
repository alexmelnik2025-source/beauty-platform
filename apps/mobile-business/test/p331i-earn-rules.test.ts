import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, Locale, LoyaltyProgram } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { EarnRulesSection } from '../src/screens/EarnRulesSection';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  nativeID?: string;
  role?: string;
  value?: string;
  onPress?: () => Promise<void>;
  onChangeText?: (text: string) => void;
};
const controls = new Set<Control>();
function useControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
}
function Container(props: Control) {
  useControl(props);
  return props.children;
}
function Leaf(props: Control) {
  useControl(props);
  return null;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: Container,
  Pressable: Container,
  Modal: Container,
  KeyboardAvoidingView: Container,
  ScrollView: Container,
  Text: Leaf,
  TextInput: Leaf,
  ActivityIndicator: Leaf,
}));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', {
    HTMLIFrameElement: class {},
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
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

const services = Array.from({ length: 5 }, (_, i) => ({ id: String(i), name: 'Salon ' + i }));
function find(label: string) {
  return [...controls].find((c) => c.accessibilityLabel === label);
}
function get(label: string) {
  expect(label).toBeTruthy();
  const control = find(label);
  expect(control, label).toBeDefined();
  return control!;
}
function setup(locale: Locale, general: string) {
  const t = DICTIONARIES[locale];
  const w = t.loyalty.editor;
  const saveLoyaltyEarnRules = vi.fn().mockRejectedValue(new Error('offline'));
  const program = {
    version: 1,
    earnRules: [{ locationId: 'loc', serviceId: '0', serviceName: 'Salon 0', points: 0 }],
  } as LoyaltyProgram;
  act(() =>
    root.render(
      createElement(EarnRulesSection, {
        api: { saveLoyaltyEarnRules } as unknown as BusinessApi,
        salon: { orgId: 'org', locationId: 'loc', currency: 'PLN' } as SalonChoice,
        program,
        t,
        locale,
        services,
        general,
        field: null,
        disabled: false,
        refreshNotice: null,
        onConflict: vi.fn(),
        onSaved: vi.fn(),
        saveGeneral: vi.fn(),
      }),
    ),
  );
  act(() => {
    get(w.change + ' · ' + w.zero + ' · 0%').onPress!();
  });
  return { t, w, saveLoyaltyEarnRules };
}

it.each([
  ['pl', 'zasada ogólna'],
  ['en', 'general rule'],
  ['uk', 'загальне правило'],
  ['ru', 'общее правило'],
] as const)(
  'distinguishes a missing general rate from an explicit zero (%s)',
  (locale, inherited) => {
    const { w } = setup(locale, '');
    expect(get(w.rate).value).toBe('0');
    expect(get('Salon 1').accessibilityHint).toBe(inherited);
    expect(get(w.change + ' · ' + w.general + ' · —')).toBeDefined();
    expect(
      [...controls].some(
        (c) =>
          typeof c.children === 'string' &&
          c.children.includes(w.general) &&
          c.children.length > w.general.length &&
          !c.children.includes('%'),
      ),
    ).toBe(true);
    expect([...controls].some((c) => c.children === fill(w.groupHint, { rate: '' }))).toBe(false);
    act(() => {
      get('Salon 0').onPress!();
    });
    expect(get('Salon 0').accessibilityHint).toBe(inherited);
  },
);

it('keeps 0% visible and replaces a previous network failure with the current field error', async () => {
  const { w, t, saveLoyaltyEarnRules } = setup('en', '0');
  expect(get('Salon 1').accessibilityHint).toBe('0%');
  const submit = () =>
    act(async () => {
      await get(w.save + ' · 1 service').onPress!();
    });
  const offline = () =>
    [...controls].some((c) => c.role === 'alert' && c.children === t.error.network);
  await submit();
  expect(offline()).toBe(true);
  act(() => {
    get(w.rate).onChangeText!(' ');
  });
  await submit();
  expect(get(w.rate)).toMatchObject({
    'aria-invalid': true,
    accessibilityHint: fill(t.loyalty.numberRange, { min: '0', max: '50' }),
  });
  const errorId = get(w.rate)['aria-describedby'];
  expect(errorId).toBeTruthy();
  expect([...controls].some((c) => c.role === 'alert' && c.nativeID === errorId)).toBe(true);
  expect(offline()).toBe(false);
  expect(saveLoyaltyEarnRules).toHaveBeenCalledTimes(1);
});
