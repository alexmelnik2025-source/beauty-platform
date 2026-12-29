import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BusinessApi, Locale, LoyaltyProgram } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { EarnRulesSection } from '../src/screens/EarnRulesSection';
import type { SalonChoice } from '../src/screens/SalonsScreen';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityHint?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-checked'?: boolean;
  nativeID?: string;
  role?: string;
  style?: ViewStyle[];
  value?: string;
  editable?: boolean;
  disabled?: boolean;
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
function setup(locale: Locale, list: typeof services | null = services) {
  const t = DICTIONARIES[locale];
  const w = t.loyalty.editor;
  const saveLoyaltyEarnRules = vi.fn();
  const onSaved = vi.fn();
  const saveGeneral = vi.fn();
  const program = { version: 1, enabled: true, earnRules: [] } as unknown as LoyaltyProgram;
  act(() =>
    root.render(
      createElement(EarnRulesSection, {
        api: { saveLoyaltyEarnRules } as unknown as BusinessApi,
        salon: { orgId: 'org', locationId: 'loc', currency: 'PLN' } as SalonChoice,
        t,
        locale,
        program,
        services: list,
        general: '5',
        field: null,
        disabled: false,
        refreshNotice: null,
        onConflict: vi.fn(),
        onSaved,
        saveGeneral,
      }),
    ),
  );
  const type = (value: string) =>
    act(() => {
      get(w.rate).onChangeText!(value);
    });
  const save = () =>
    get(
      [...controls].find((c) => c.accessibilityLabel?.startsWith(w.save + ' · '))!
        .accessibilityLabel!,
    );
  function open() {
    act(() => {
      get(w.newGroup).onPress!();
    });
    expect(save().disabled).toBe(true);
    act(() => {
      get('Salon 0').onPress!();
    });
  }
  return { t, w, open, save, type, saveLoyaltyEarnRules, onSaved, saveGeneral, program };
}
it.each([
  ['pl', 'usługa', 'usługi', 'usług'],
  ['en', 'service', 'services', 'services'],
  ['uk', 'послуга', 'послуги', 'послуг'],
  ['ru', 'услуга', 'услуги', 'услуг'],
] as const)(
  'labels the group and links errors to the full-width rate at 320px / 200% (%s)',
  async (locale, one, few, many) => {
    const { t, w, open, save, type, saveLoyaltyEarnRules } = setup(locale);
    open();
    expect(get(w.search).value).toBe('');
    expect(get('Salon 0')).toMatchObject({ accessibilityRole: 'checkbox', 'aria-checked': true });
    expect(save()).toMatchObject({
      accessibilityRole: 'button',
      accessibilityLabel: w.save + ' · 1 ' + one,
    });
    for (let i = 1; i < 5; i++) {
      act(() => {
        get('Salon ' + i).onPress!();
      });
      expect(save().accessibilityLabel).toBe(
        w.save + ' · ' + (i + 1) + ' ' + (i === 4 ? many : few),
      );
    }
    for (const value of ['', '   ', '-1', '1,5', '1.5', '2 0', '51', 'abc', '0000001']) {
      type(value);
      await act(async () => {
        await save().onPress!();
      });
      const field = get(w.rate);
      const message = fill(t.loyalty.numberRange, { min: '0', max: '50' });
      expect(field).toMatchObject({ 'aria-invalid': true, accessibilityHint: message, value });
      expect(
        [...controls].find((c) => c.role === 'alert' && c.nativeID === field['aria-describedby'])
          ?.children,
      ).toContain(message);
    }
    expect(saveLoyaltyEarnRules).not.toHaveBeenCalled();
    type('50');
    expect(get(w.rate)['aria-invalid']).toBe(false);
    const group = [...controls].find((c) =>
      React.Children.toArray(c.children).some(
        (child) =>
          React.isValidElement<Control>(child) &&
          child.props.accessibilityLabel === w.rate &&
          child.props.value === '50',
      ),
    );
    expect(StyleSheet.flatten(group?.style)?.width).toBe('100%');
  },
);

it.each([new Error('offline'), { version: 2, enabled: true }])(
  'keeps the draft after failed or incomplete save and retries once (%#)',
  async (failure) => {
    const { open, type, save, w, t, saveLoyaltyEarnRules, onSaved, program } = setup('en');
    open();
    type('0');
    if (failure instanceof Error) saveLoyaltyEarnRules.mockRejectedValueOnce(failure);
    else saveLoyaltyEarnRules.mockResolvedValueOnce(failure);
    await act(async () => {
      await save().onPress!();
    });
    expect(onSaved).not.toHaveBeenCalled();
    expect([...controls].some((c) => c.role === 'alert' && c.children === t.error.network)).toBe(
      true,
    );
    expect(get(w.rate).value).toBe('0');
    expect(get('Salon 0')['aria-checked']).toBe(true);
    let resolve!: (p: LoyaltyProgram) => void;
    saveLoyaltyEarnRules.mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const press = save().onPress!;
    act(() => {
      void press();
      void press();
    });
    expect(save().disabled).toBe(true);
    expect(get(w.rate).editable).toBe(false);
    expect(saveLoyaltyEarnRules.mock.calls).toEqual(
      Array(2).fill(['org', 'loc', { rules: [{ serviceId: '0', points: 0 }] }]),
    );
    await act(async () => {
      resolve(program);
    });
    expect(onSaved).toHaveBeenCalledOnce();
    expect(find(w.rate)).toBeUndefined();
  },
);
it('allows editing the general rate without services', async () => {
  const { w, t, saveGeneral, type, save } = setup('ru', []);
  expect(find(w.newGroup)).toBeUndefined();
  expect([...controls].some((c) => c.children === t.loyalty.noServices)).toBe(true);
  act(() => {
    get(w.change + ' · ' + w.general + ' · 5%').onPress!();
  });
  type('50');
  await act(async () => {
    await save().onPress!();
  });
  expect(saveGeneral).toHaveBeenCalledWith('50');
});
it('hides group actions until services arrive', () => {
  const { w } = setup('pl', null);
  expect(find(w.newGroup)).toBeUndefined();
  expect([...controls].some((c) => c.role === 'heading' && c.children === w.earn)).toBe(true);
});
