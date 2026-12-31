import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, LoyaltyProgram } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { EarnRulesSection } from '../src/screens/EarnRulesSection';
import type { SalonChoice } from '../src/screens/SalonsScreen';

import { earnServices, earnToSave } from '../src/earnRules';
import { loyaltyMoney } from '../src/loyalty';
import { loyaltySections } from '../src/screens/useLoyaltyLoad';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: string;
  'aria-checked'?: boolean;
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

const service = { id: 'cut', name: 'Haircut' };
const rule = { locationId: 'loc', serviceId: service.id, serviceName: service.name, points: 5 };
const program = { version: 1, enabled: true, earnRules: [rule] } as LoyaltyProgram;
const salon = { orgId: 'org', locationId: 'loc', currency: 'PLN' } as SalonChoice;
const t = DICTIONARIES.en;
const w = t.loyalty.editor;

function control(label: string) {
  const match = [...controls].find((c) => c.accessibilityLabel === label);
  expect(match, label).toBeDefined();
  return match!;
}
function edit() {
  const saveLoyaltyEarnRules = vi.fn();
  const api = { saveLoyaltyEarnRules } as unknown as BusinessApi;
  const onSaved = vi.fn();
  act(() =>
    root.render(
      createElement(EarnRulesSection, {
        api,
        salon,
        program,
        t,
        locale: 'en',
        services: [service],
        general: '10',
        field: null,
        disabled: false,
        refreshNotice: null,
        onConflict: vi.fn(),
        onSaved,
        saveGeneral: vi.fn(),
      }),
    ),
  );
  act(() => {
    control(w.change + ' · 1 service · 5%').onPress!();
  });
  const type = (value: string) =>
    act(() => {
      control(w.rate).onChangeText!(value);
    });
  const submit = () => control(w.save + ' · 1 service').onPress!();
  return {
    saveLoyaltyEarnRules,
    onSaved,
    type,
    submit,
    cache: loyaltySections(api, salon).program,
  };
}

it('keeps one row per service even with duplicate or incomplete catalog entries', () => {
  const catalog = [
    service,
    service,
    { id: '', name: 'Unknown' },
    { id: 'wash' },
  ] as (typeof service)[];
  expect(earnServices(program, 'loc', catalog)).toEqual([service, { id: 'wash', name: 'wash' }]);
});

it('keeps inherited rates separate from zero and displays PLN down to one grosz', () => {
  expect(earnToSave({ cut: ' ', wash: '0' }, [service])).toEqual({
    ok: true,
    save: { rules: [{ serviceId: 'wash', points: 0 }] },
  });
  for (const amount of [0.01, 19.99, 100.05]) {
    expect(loyaltyMoney(amount, 'PLN', 'pl').replace(/\s/g, ' ')).toBe(
      amount.toFixed(2).replace('.', ',') + ' zł',
    );
  }
});

it('retries a zero override after invalid replies without publishing them or losing selection at 320px / 200%', async () => {
  const { saveLoyaltyEarnRules, onSaved, type, submit, cache } = edit();
  for (const value of ['', '-1', '0.01', '1,5', '51']) {
    type(value);
    await act(submit);
    expect(control(w.rate)['aria-invalid']).toBe(true);
  }
  expect(saveLoyaltyEarnRules).not.toHaveBeenCalled();
  type('0');
  for (const response of [
    { ...program, earnRules: [{ ...rule, points: undefined }] },
    null,
    {},
    { earnRules: [] },
    { ...program, earnRules: [null] },
    ...[-1, 1.5, 51].map((points) => ({ ...program, earnRules: [{ ...rule, points }] })),
    new Error('offline'),
  ]) {
    if (response instanceof Error) saveLoyaltyEarnRules.mockRejectedValueOnce(response);
    else saveLoyaltyEarnRules.mockResolvedValueOnce(response);
    await act(submit);
    expect(onSaved).not.toHaveBeenCalled();
    expect(cache.fresh()).toBeNull();
    expect(control(w.rate).value).toBe('0');
    expect(control(service.name)).toMatchObject({
      accessibilityRole: 'checkbox',
      'aria-checked': true,
    });
    expect([...controls].some((c) => c.role === 'alert' && c.children === t.error.network)).toBe(
      true,
    );
  }
  const saved = { ...program, earnRules: [{ ...rule, points: 0 }] };
  saveLoyaltyEarnRules.mockClear().mockResolvedValueOnce(saved);
  await act(async () => {
    await Promise.all([submit(), submit()]);
  });
  expect(saveLoyaltyEarnRules.mock.calls).toEqual([
    ['org', 'loc', { rules: [{ serviceId: 'cut', points: 0 }] }],
  ]);
  expect(onSaved).toHaveBeenCalledOnce();
  expect(cache.fresh()).toEqual(saved);
});

it('does not notify the departed screen after a late success', async () => {
  const { saveLoyaltyEarnRules, onSaved, submit, type } = edit();
  type('50');
  let finish!: (value: unknown) => void;
  saveLoyaltyEarnRules.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  let pending!: Promise<void>;
  act(() => {
    pending = submit();
  });
  act(() => root.render(null));
  finish({ ...program, earnRules: [{ ...rule, points: 50 }] });
  await pending;
  expect(onSaved).not.toHaveBeenCalled();
});
