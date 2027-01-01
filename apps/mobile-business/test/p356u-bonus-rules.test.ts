import React, { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  BusinessApi,
  type LoyaltyProgram,
  type LoyaltyBonusRules,
  type LoyaltyAccount,
} from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { loyaltyCount } from '../src/loyaltyWords';
import { ClientBonusSection } from '../src/screens/ClientBonusSection';
import { BonusRulesSection } from '../src/screens/BonusRulesSection';
import { EarnRulesSection } from '../src/screens/EarnRulesSection';
import type { SalonChoice } from '../src/screens/SalonsScreen';
import { loyaltySections } from '../src/screens/useLoyaltyLoad';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  'aria-invalid'?: boolean;
  value?: string;
  editable?: boolean;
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

const t = DICTIONARIES.en;
const w = t.loyalty.editor;
const salon = { orgId: 'org', locationId: 'loc', currency: 'PLN' } as SalonChoice;
const program: LoyaltyProgram = {
  version: 1,
  enabled: true,
  cashbackPercent: 0,
  earnRules: [],
  mode: 'points',
  stampsPerVisit: 1,
  pointsPerUnit: 10,
  spendUnitGrosze: 5000,
  minSpendGrosze: 0,
  pointsValidityDays: null,
  maxDiscountPercent: 100,
  allowStacking: false,
  marketplaceEnabled: false,
};
function setup() {
  return {
    api: new BusinessApi('', { get: vi.fn(), set: vi.fn() }),
    t,
    salon,
    locale: 'en' as const,
  };
}
function control(label: string) {
  const matches = [...controls].filter((c) => c.accessibilityLabel === label);
  expect(matches, label).toHaveLength(1);
  return matches[0]!;
}
function type(label: string, value: string) {
  act(() => {
    control(label).onChangeText!(value);
  });
}
async function press(label: string, taps = 1) {
  const submit = control(label).onPress!;
  await act(async () => {
    await Promise.all(Array.from({ length: taps }, () => submit()));
  });
}
function texts() {
  return [...controls].map((c) => c.children).filter((c) => typeof c === 'string');
}

it('rejects 100% on the general rate and retries 0% without creating a service override', async () => {
  const props = setup();
  const saveGeneral = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(undefined);
  const override = vi.spyOn(props.api, 'saveLoyaltyEarnRules');
  act(() =>
    root.render(
      createElement(EarnRulesSection, {
        ...props,
        program: { ...program, cashbackPercent: 10 },
        services: [{ id: 'cut', name: 'Cut' }],
        general: '10',
        field: null,
        disabled: false,
        refreshNotice: null,
        onConflict: vi.fn(),
        onSaved: vi.fn(),
        saveGeneral,
      }),
    ),
  );
  await press(w.change + ' · ' + w.general + ' · 10%');
  const save = w.save + ' · ' + loyaltyCount('en', 'services', 1);
  type(w.rate, '100');
  await press(save);
  expect(control(w.rate)['aria-invalid']).toBe(true);
  expect(saveGeneral).not.toHaveBeenCalled();
  type(w.rate, '0');
  await press(save, 2);
  expect(saveGeneral.mock.calls).toEqual([['0']]);
  expect(texts()).toContain(t.error.network);
  expect(control(w.rate).value).toBe('0');
  await press(save);
  expect(saveGeneral.mock.calls).toEqual([['0'], ['0']]);
  expect(texts()).not.toContain(t.error.network);
  expect(override).not.toHaveBeenCalled();
});

it('keeps deletion of the last promotion pending until the server confirms an empty list', async () => {
  const props = setup();
  const { promos, team } = loyaltySections(props.api, salon);
  await team.save(Promise.resolve([]));
  await promos.save(
    Promise.resolve({
      rules: [
        {
          id: 'r',
          name: 'Monday',
          staff: [],
          weekdays: [1],
          multiplier: 2,
          extraPoints: 0,
          withinDays: null,
        },
      ],
    }),
  );
  const write = vi
    .spyOn(props.api, 'saveLoyaltyBonusRules')
    .mockResolvedValueOnce({ rules: undefined } as unknown as LoyaltyBonusRules)
    .mockResolvedValueOnce({ rules: [] });
  await act(async () =>
    root.render(
      createElement(BonusRulesSection, { ...props, open: true, onOpen: vi.fn(), general: 0 }),
    ),
  );
  await press(t.loyalty.bonusChange);
  await press(fill(t.loyalty.bonusRemove, { n: '1' }));
  await press(t.loyalty.bonusSave, 2);
  expect(write.mock.calls).toEqual([['org', { rules: [] }]]);
  expect(promos.fresh()).toBeNull();
  expect(texts()).not.toContain(t.loyalty.bonusSaved);
  await press(t.loyalty.bonusSave);
  expect(write).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenLastCalledWith('org', { rules: [] });
  expect(promos.fresh()).toEqual({ rules: [] });
  expect(texts()).toContain(t.loyalty.bonusNone);
  expect(texts()).toContain(t.loyalty.bonusSaved);
});

const account: LoyaltyAccount = {
  customer: { id: 'c', name: 'Ada' },
  mode: 'points',
  tier: null,
  balance: 1.5,
  lifetimeEarned: 5,
  coupons: [],
  transactions: [],
};
async function client(data: LoyaltyAccount) {
  const props = setup();
  const onAccount = vi.fn();
  vi.spyOn(props.api, 'loyaltyProgram').mockResolvedValue(program);
  await act(async () =>
    root.render(
      createElement(ClientBonusSection, {
        ...props,
        customerId: 'c',
        timeZone: 'Europe/Warsaw',
        account: data,
        onAccount,
      }),
    ),
  );
  return { api: props.api, onAccount };
}
it.each([
  [0, 'VIP'],
  [100, 'VIP · −100%'],
] as const)('shows a %i%% tier with no earning rules', async (discountPercent, tier) => {
  await client({
    ...account,
    tier: {
      basis: 'visits',
      periodDays: 30,
      value: 5,
      current: { name: 'VIP', discountPercent },
      next: null,
    },
  });
  expect(texts()).toContain(fill(t.clients.tier, { tier }));
});

it('reuses the debit key after incomplete history and a refresh confirming no change', async () => {
  const { api, onAccount } = await client(account);
  const b = t.clients.bonus;
  const cleared = { ...account, balance: 0 };
  const write = vi
    .spyOn(api, 'adjustLoyaltyBalance')
    .mockResolvedValueOnce({ ...cleared, transactions: undefined } as unknown as LoyaltyAccount)
    .mockResolvedValueOnce(cleared);
  const read = vi
    .spyOn(api, 'loyaltyAccount')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(account);
  await press(b.adjustOpen);
  type(b.adjustPoints, '-1,5');
  type(b.adjustReason, 'Correction');
  await press(b.adjust, 2);
  expect(onAccount).not.toHaveBeenCalled();
  expect(control(b.adjustPoints).editable).toBe(false);
  expect(write).toHaveBeenCalledTimes(1);
  await press(t.day.refresh, 2);
  expect(read).toHaveBeenCalledTimes(2);
  expect(onAccount.mock.calls).toEqual([[account]]);
  expect(control(b.adjustPoints).editable).toBe(true);
  type(b.adjustPoints, '-1.50');
  await press(b.adjust, 2);
  const key = write.mock.calls[0]![4];
  expect(key).toMatch(/\S/);
  const debit = ['org', 'c', -1.5, 'Correction', key];
  expect(write.mock.calls).toEqual([debit, debit]);
  expect(onAccount.mock.calls).toEqual([[account], [cleared]]);
  expect(texts()).toContain(b.adjusted);
});

it('does not refresh the account if a debit fails after leaving the card', async () => {
  const { api, onAccount } = await client(account);
  const b = t.clients.bonus;
  let reject!: (error: Error) => void;
  const write = vi.spyOn(api, 'adjustLoyaltyBalance').mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  const read = vi.spyOn(api, 'loyaltyAccount').mockResolvedValue(account);
  await press(b.adjustOpen);
  type(b.adjustPoints, '-1');
  type(b.adjustReason, 'Correction');
  await press(b.adjust);
  expect(write).toHaveBeenCalledOnce();
  act(() => root.render(null));
  await act(async () => reject(new Error('offline')));
  expect(read).not.toHaveBeenCalled();
  expect(onAccount).not.toHaveBeenCalled();
});
