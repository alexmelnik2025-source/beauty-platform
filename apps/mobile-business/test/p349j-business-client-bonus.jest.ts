import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { BusinessApi, type LoyaltyAccount, type LoyaltyProgram } from '../src/api';
import { formatPrice } from '../src/day';
import { DICTIONARIES } from '../src/i18n';
import { ClientBonusSection } from '../src/screens/ClientBonusSection';

type Button = {
  accessibilityLabel: string;
  accessibilityState: { busy?: boolean; disabled?: boolean };
  onPress(): Promise<void>;
  children: ReactNode;
};
type Field = {
  accessibilityLabel: string;
  editable: boolean;
  onChangeText(value: string): void;
};
const mockButtons = new Map<string, Button>();
const mockFields = new Map<string, Field>();
const mockTexts = new Set<string>();

// Keep the real form, buttons, draft store and React lifecycle. Observe mounted native controls.
jest.mock('react-native', () => {
  const { useLayoutEffect } = jest.requireActual<typeof import('react')>('react');
  function useControl<T extends { accessibilityLabel: string }>(map: Map<string, T>, props: T) {
    useLayoutEffect(() => {
      map.set(props.accessibilityLabel, props);
      return () => {
        map.delete(props.accessibilityLabel);
      };
    });
  }
  return {
    ...jest.requireActual<object>('react-native-web'),
    useWindowDimensions: () => ({ width: 320, height: 640, scale: 1, fontScale: 2 }),
    View: ({ children }: { children: ReactNode }) => children,
    ActivityIndicator: () => null,
    Text: ({ children }: { children: string }) => {
      useLayoutEffect(() => {
        mockTexts.add(children);
        return () => {
          mockTexts.delete(children);
        };
      });
      return null;
    },
    Pressable: (props: Button) => {
      useControl(mockButtons, props);
      return props.children;
    },
    TextInput: (props: Field) => {
      useControl(mockFields, props);
      return null;
    },
  };
});

const t = DICTIONARIES.pl;
const b = t.clients.bonus;
const empty: LoyaltyAccount = {
  customer: { id: 'client', name: 'Anna' },
  mode: 'points',
  tier: null,
  balance: 0,
  lifetimeEarned: 0,
  coupons: [],
  transactions: [],
};
const credited: LoyaltyAccount = {
  ...empty,
  balance: 2.25,
  transactions: [
    {
      id: 'new',
      customer: empty.customer,
      type: 'adjust',
      points: 2.25,
      balanceAfter: 2.25,
      appointmentId: null,
      reversesId: null,
      expiresAt: null,
      actorUserId: null,
      note: 'Correction',
      createdAt: '2026-12-31T12:20:00Z',
    },
  ],
};
const program: LoyaltyProgram = {
  enabled: true,
  version: 1,
  cashbackPercent: 5,
  earnRules: [],
  mode: 'points',
  stampsPerVisit: 1,
  pointsPerUnit: 10,
  spendUnitGrosze: 5000,
  minSpendGrosze: 0,
  pointsValidityDays: null,
  maxDiscountPercent: 50,
  allowStacking: false,
  marketplaceEnabled: false,
};

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener: () => {},
    ownerDocument: { addEventListener: () => {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  jest.restoreAllMocks();
});

async function mount(account = empty, enabled = true) {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  jest.spyOn(api, 'loyaltyProgram').mockResolvedValue({ ...program, enabled });
  const write = jest.spyOn(api, 'adjustLoyaltyBalance').mockResolvedValue(credited);
  const read = jest.spyOn(api, 'loyaltyAccount').mockResolvedValue(empty);
  const onAccount = jest.fn();
  const onWrite = jest.fn();
  await act(async () =>
    root.render(
      createElement(ClientBonusSection, {
        api,
        t,
        locale: 'pl',
        customerId: account.customer.id,
        account,
        onAccount,
        onWrite,
        timeZone: 'Europe/Warsaw',
        salon: {
          orgId: 'org',
          orgName: 'Org',
          locationId: 'loc',
          locationName: 'Salon',
          city: 'Warsaw',
          currency: 'PLN',
          role: 'owner',
        },
      }),
    ),
  );
  return { write, read, onAccount, onWrite };
}

async function edit() {
  await act(async () => mockButtons.get(b.adjustOpen)!.onPress());
  await act(async () => mockFields.get(b.adjustPoints)!.onChangeText('+2,25'));
  await act(async () => mockFields.get(b.adjustReason)!.onChangeText('Correction'));
  return mockButtons.get(b.adjust)!;
}

it('hides the empty card when the program is off', async () => {
  await mount(empty, false);
  expect(mockTexts.size).toBe(0);
  expect(mockButtons.size).toBe(0);
});

it.each([0, -0.25])(
  'shows the signed balance %s without empty coupon or history sections',
  async (balance) => {
    await mount({ ...empty, balance });
    expect(mockTexts).toContain(t.clients.bonuses);
    expect(mockTexts).toContain(formatPrice(balance * 100, 'PLN', 'pl'));
    expect(mockTexts).not.toContain(t.clients.coupons);
    expect(mockTexts).not.toContain(b.historyTitle);
    expect(mockButtons.has(b.adjustOpen)).toBe(true);
  },
);

it('submits one credit for two taps and locks the editor until the response', async () => {
  const { write, onAccount, onWrite, read } = await mount();
  const save = await edit();
  const pending = Promise.withResolvers<LoyaltyAccount>();
  write.mockReturnValueOnce(pending.promise);
  await act(async () => {
    await Promise.all([save.onPress(), save.onPress()]);
  });
  expect(mockButtons.get(b.adjust)?.accessibilityState).toMatchObject({
    busy: true,
    disabled: true,
  });
  expect(mockFields.get(b.adjustPoints)?.editable).toBe(false);
  expect(mockFields.get(b.adjustReason)?.editable).toBe(false);
  expect(onAccount).not.toHaveBeenCalled();
  await act(async () => pending.resolve(credited));
  expect(onWrite).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith(
    'org',
    'client',
    2.25,
    'Correction',
    expect.stringMatching(/\S/),
  );
  expect(read).not.toHaveBeenCalled();
  expect(onAccount).toHaveBeenCalledTimes(1);
  expect(onAccount).toHaveBeenCalledWith(credited);
  expect(mockTexts).toContain(b.adjusted);
  expect(mockFields.size).toBe(0);
});

it('ignores a successful credit after leaving the client card', async () => {
  const { write, onAccount, read } = await mount();
  const save = await edit();
  const pending = Promise.withResolvers<LoyaltyAccount>();
  write.mockReturnValueOnce(pending.promise);
  await act(async () => save.onPress());
  expect(write).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => pending.resolve(credited));
  expect(onAccount).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

it('retries only verification after a lost response and finds the credit in history', async () => {
  const { write, read, onAccount } = await mount();
  write.mockRejectedValueOnce(new Error('Lost response'));
  read.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(credited);
  const save = await edit();
  await act(async () => save.onPress());
  expect(read).toHaveBeenCalledTimes(1);
  expect(mockButtons.get(b.adjust)?.accessibilityState.disabled).toBe(true);
  expect(onAccount).not.toHaveBeenCalled();
  await act(async () => mockButtons.get(t.day.refresh)!.onPress());
  expect(read).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledTimes(1);
  expect(onAccount).toHaveBeenCalledWith(credited);
  expect(mockTexts).toContain(b.adjusted);
  expect(mockButtons.has(b.adjust)).toBe(false);
});
