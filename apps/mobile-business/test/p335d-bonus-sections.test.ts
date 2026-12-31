import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  Children,
  isValidElement,
  act,
  createElement,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import type { BusinessApi } from '../src/api';
import { createDraftStore, FormDrafts } from '../src/formDrafts';
import { DICTIONARIES, fill } from '../src/i18n';
import { loyaltyWords } from '../src/loyaltyWords';
import { BonusRulesSection } from '../src/screens/BonusRulesSection';
import { ClientBonusSection } from '../src/screens/ClientBonusSection';

type Control = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityRole?: string;
  accessibilityHint?: string;
  style?: ViewStyle;
  value?: string;
  onChangeText?: (text: string) => void;
  onPress?: () => void | Promise<void>;
};
const controls = new Set<Control>();
function useControl(props: Control) {
  useLayoutEffect(() => {
    controls.add(props);
    return () => {
      controls.delete(props);
    };
  }, [props]);
  return null;
}
function Group(props: Control) {
  useControl(props);
  return props.children;
}
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: Group,
  Text: useControl,
  Pressable: useControl,
  TextInput: useControl,
  ActivityIndicator: () => null,
}));
const { createRoot } = await vi.importActual<{
  createRoot(container: object): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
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
const l = t.loyalty;
const b = t.clients.bonus;
const props = {
  t,
  locale: 'ru' as const,
  salon: {
    orgId: 'org',
    locationId: 'loc',
    role: 'owner' as const,
    city: 'Warsaw',
    orgName: 'Salon',
    locationName: 'Salon',
    currency: 'PLN',
  },
};
const rule = {
  id: 'r',
  name: 'Promo',
  multiplier: 2,
  extraPoints: 0,
  weekdays: [],
  staff: [],
  withinDays: null,
};
const account = {
  customer: { id: 'c', name: 'Anna' },
  mode: 'points' as const,
  tier: null,
  balance: 5.25,
  lifetimeEarned: 10,
  coupons: [],
  transactions: [],
};
const find = (label: string) => [...controls].find((c) => c.accessibilityLabel === label);
function change(label: string, value: string) {
  act(() => find(label)!.onChangeText!(value));
}
async function press(label: string, times = 1) {
  const button = find(label);
  expect(button?.accessibilityRole, label).toBe('button');
  await act(async () => {
    await Promise.all(Array.from({ length: times }, () => button!.onPress!()));
  });
}
function expectWrappingRow(label: string) {
  const row = [...controls].find((c) =>
    Children.toArray(c.children).some(
      (child) => isValidElement<{ label?: string }>(child) && child.props.label === label,
    ),
  );
  expect(StyleSheet.flatten(row?.style)?.flexWrap).toBe('wrap');
}
async function rules(rows: unknown[] = [], team: unknown[] = [], store = createDraftStore()) {
  const saveLoyaltyBonusRules = vi.fn().mockResolvedValue({ rules: [rule] });
  const staff = vi.fn().mockResolvedValueOnce(team).mockResolvedValue([]);
  const api = {
    loyaltyBonusRules: vi.fn().mockResolvedValue({ rules: rows }),
    staff,
    saveLoyaltyBonusRules,
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(FormDrafts, {
        store,
        children: createElement(BonusRulesSection, {
          ...props,
          salon: { ...props.salon },
          api,
          open: true,
          onOpen: vi.fn(),
          general: 5,
        }),
      }),
    ),
  );
  return saveLoyaltyBonusRules;
}
const field = (label: string) => fill(label, { n: '1' });
it.each([
  [l.bonusName, '   ', l.bonusProblem.name],
  [l.bonusMultiplier, '-2', l.bonusProblem.multiplier],
  [l.bonusMultiplier, '1.5', l.bonusProblem.multiplier],
  [l.bonusExtra, '-1', l.bonusProblem.extra],
  [l.bonusExtra, '0,5', l.bonusProblem.extra],
  [l.bonusWithin, '-3', l.bonusProblem.within],
  [l.bonusWithin, '1.5', l.bonusProblem.within],
  [l.bonusMultiplier, '', l.bonusProblem.nothing],
])('marks %s for invalid value "%s" without saving', async (label, value, error) => {
  const save = await rules([rule]);
  await press(l.bonusChange);
  change(field(label), value);
  await press(l.bonusSave);
  expect(find(field(label))?.accessibilityHint).toContain(field(error));
  expect(save).not.toHaveBeenCalled();
});
it('keeps the custom rule on failure and submits empty optional fields once per attempt', async () => {
  const save = await rules();
  save.mockRejectedValueOnce(new Error('offline'));
  await press(loyaltyWords.ru.custom);
  expectWrappingRow(l.bonusSave);
  change(field(l.bonusName), ' Promo ');
  change(field(l.bonusExtra), '');
  await press(l.bonusSave, 2);
  expect(save).toHaveBeenCalledTimes(1);
  expect(find(field(l.bonusName))?.value).toBe(' Promo ');
  await press(l.bonusSave, 2);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith('org', {
    rules: [
      {
        name: 'Promo',
        multiplier: 2,
        extraPoints: 0,
        withinDays: null,
        weekdays: [],
        staffIds: [],
      },
    ],
  });
  expect(find(l.bonusChange)).toBeDefined();
});
it.each([
  { name: ' ' },
  { multiplier: -2 },
  { extraPoints: -1 },
  { withinDays: -3 },
  { weekdays: [8] },
  { multiplier: 1.5 },
  { staff: [null] },
  { staff: [{ id: ' ', displayName: 'Anna' }] },
  { id: ' ' },
])('blocks replacement of malformed rules %j', async (patch) => {
  await rules([{ ...rule, ...patch }]);
  expect(find(l.bonusChange)).toBeUndefined();
  expect(find(t.day.refresh + ' · ' + loyaltyWords.ru.promos)).toBeDefined();
});
it('recovers from a missing team member without opening an incomplete editor', async () => {
  await rules([], [null]);
  expect(find(l.bonusChange)).toBeUndefined();
  await press(t.day.refresh + ' · ' + loyaltyWords.ru.specialist);
  expect(find(l.bonusChange)).toBeDefined();
});

async function client(program: unknown = { enabled: true }, data: unknown = account) {
  const loyaltyProgram = vi
    .fn()
    .mockResolvedValueOnce(program)
    .mockResolvedValue({ enabled: true });
  const write = vi.fn().mockResolvedValue({ ...account, balance: 3.74 });
  const onAccount = vi.fn();
  const api = {
    loyaltyProgram,
    adjustLoyaltyBalance: write,
    loyaltyAccount: vi.fn().mockResolvedValue(account),
  } as unknown as BusinessApi;
  await act(async () =>
    root.render(
      createElement(ClientBonusSection, {
        ...props,
        api,
        account: data as typeof account,
        customerId: 'c',
        timeZone: 'Europe/Warsaw',
        onAccount,
      }),
    ),
  );
  return { write, onAccount, loyaltyProgram };
}
it.each([{}, { enabled: 'false' }, null])(
  'retries an incomplete program %j for an empty account',
  async (program) => {
    const { loyaltyProgram } = await client(program, { ...account, balance: 0, lifetimeEarned: 0 });
    await press(t.day.refresh, 2);
    expect(loyaltyProgram).toHaveBeenCalledTimes(2);
    expect(find(b.adjustOpen)).toBeDefined();
  },
);
it('allows a read-only retry for blank transaction IDs', async () => {
  const { onAccount } = await client(undefined, {
    ...account,
    transactions: [
      { id: ' ', type: 'adjust', points: 1, balanceAfter: 1, createdAt: '2026-01-01' },
    ],
  });
  expect(find(b.adjustOpen)).toBeUndefined();
  await press(t.day.refresh);
  expect(onAccount).toHaveBeenCalledWith(account);
});
it('validates both fields and retries a negative fraction with the same key', async () => {
  const { write, onAccount } = await client();
  await press(b.adjustOpen);
  expectWrappingRow(b.adjust);
  for (const amount of ['', '-1.511']) {
    change(b.adjustPoints, amount);
    await press(b.adjust);
    expect(find(b.adjustPoints)?.accessibilityHint).toContain(b.problem.points);
  }
  change(b.adjustPoints, '−1,51');
  await press(b.adjust);
  expect(find(b.adjustReason)?.accessibilityHint).toContain(b.problem.reason);
  expect(write).not.toHaveBeenCalled();
  change(b.adjustReason, ' Correction ');
  write.mockRejectedValueOnce(new Error('offline'));
  await press(b.adjust, 2);
  expect(write).toHaveBeenCalledTimes(1);
  change(b.adjustPoints, '-1.51');
  await press(b.adjust, 2);
  expect(write).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenLastCalledWith('org', 'c', -1.51, 'Correction', expect.any(String));
  expect(write.mock.calls[1]).toEqual(write.mock.calls[0]);
  expect(onAccount).toHaveBeenLastCalledWith({ ...account, balance: 3.74 });
});
it('ignores a late balance response after leaving the client', async () => {
  const { write, onAccount } = await client();
  let resolve!: (value: unknown) => void;
  write.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await press(b.adjustOpen);
  change(b.adjustPoints, '1');
  change(b.adjustReason, 'Correction');
  await press(b.adjust, 2);
  expect(write).toHaveBeenCalledTimes(1);
  act(() => root.render(null));
  await act(async () => resolve({ ...account, balance: 6.25 }));
  expect(onAccount).not.toHaveBeenCalled();
});

it('keeps the new editor intact when a rule save finishes after leaving', async () => {
  const store = createDraftStore();
  const save = await rules([rule], [], store);
  let resolve!: (value: unknown) => void;
  save.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await press(l.bonusChange);
  change(field(l.bonusName), 'Previous');
  let pending!: Promise<void> | void;
  act(() => {
    pending = find(l.bonusSave)!.onPress!();
  });
  expect(save).toHaveBeenCalledOnce();
  act(() => root.render(null));
  await rules([rule], [], store);
  expect(find(field(l.bonusName))?.value).toBe('Previous');
  change(field(l.bonusName), 'New');
  await act(async () => {
    resolve({ rules: [rule] });
    await pending;
  });
  expect(find(field(l.bonusName))?.value).toBe('New');
});
