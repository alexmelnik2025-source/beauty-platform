import { act, createElement, type ReactNode } from 'react';
import { Text } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClientApi, type ClientLoyaltyCard, type ClientVoucher } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { BonusesView } from '../src/screens/BonusesView';
import { VouchersView } from '../src/screens/VouchersView';
import { walletWords } from '../src/screens/walletWords';
import { Button, FieldInput } from '../src/ui';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: vi.fn(() => null),
  View: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/ui', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
  Pressable: vi.fn(() => null),
  FieldInput: vi.fn(() => null),
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  colors: {},
}));
// The leaf controls render no DOM. React still owns effects, updates and unmounting.
const { createRoot } = await vi.importActual<{
  createRoot(container: unknown): { render(node: ReactNode): void; unmount(): void };
}>('react-dom/client');
function createTestRoot() {
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  return createRoot(
    Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument }),
  );
}
let root: ReturnType<typeof createTestRoot>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  root = createTestRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const t = DICTIONARIES.pl;
const w = walletWords.pl;
const labels = () => vi.mocked(Text).mock.calls.map(([p]) => p.children);
const card = {
  organization: { id: 'o', name: 'Studio' },
  enabled: true,
  currency: 'PLN',
  balance: 12,
  coupons: [],
  bonuses: [],
  history: [],
};
async function bonuses(fields: object) {
  const item = { ...card, ...fields } as unknown as ClientLoyaltyCard;
  await act(async () =>
    root.render(createElement(BonusesView, { t, locale: 'pl', items: [item], onBook: vi.fn() })),
  );
}
it('does not promise spending below the threshold when missing is omitted', async () => {
  await bonuses({ spending: { percent: 40, minimumBalance: 20, partly: false } });
  expect(labels()).not.toContain(w.canSpend);
});
it.each(['coupons', 'bonuses', 'history'])('keeps the balance when %s is omitted', async (key) => {
  await bonuses({ [key]: undefined });
  expect(labels()).toContainEqual(expect.stringMatching(/12\s*zł/));
});
async function vouchers(items: ClientVoucher[] = []) {
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  vi.spyOn(api, 'signedIn', 'get').mockReturnValue(true);
  const add = vi.spyOn(api, 'addVoucher');
  await act(async () =>
    root.render(
      createElement(VouchersView, {
        api,
        t,
        locale: 'pl',
        items,
        onAdded: vi.fn(),
        onBuy: vi.fn(),
        onOrder: vi.fn(),
        onSessionEnded: vi.fn(),
      }),
    ),
  );
  return add;
}
it('keeps the purchase and remaining balance when uses are missing', async () => {
  await vouchers([
    {
      id: 'v',
      code: 'ABCD1234',
      salonName: 'Studio',
      currency: 'PLN',
      amountGrosze: 5000,
      balanceGrosze: 3000,
      status: 'active',
      soldDate: '2026-12-01',
      validUntil: null,
    } as ClientVoucher,
  ]);
  expect(labels()).toContainEqual(expect.stringMatching(/30\s*zł/));
  expect(labels()).toContainEqual(expect.arrayContaining([w.bought]));
});
function press(label: string) {
  const button = vi
    .mocked(Button)
    .mock.calls.findLast(([p]) => p.label === label || p.a11yLabel === label)![0];
  return act(async () => {
    button.onPress();
  });
}
it.each([{ choices: [] }, { choices: undefined }])(
  'allows retry when no voucher is returned and choices are %j',
  async ({ choices }) => {
    const add = await vouchers();
    add
      .mockResolvedValueOnce({ voucher: null, chooseSalon: choices! })
      .mockResolvedValueOnce({ voucher: null, chooseSalon: [{ locationId: 'a', name: 'Studio' }] });
    await press(w.add);
    await act(async () => vi.mocked(FieldInput).mock.lastCall![0].onChangeText!('abcd 1234'));
    await press(w.submit);
    expect(vi.mocked(FieldInput).mock.lastCall![0].value).toBe('abcd 1234');
    expect(vi.mocked(Button).mock.calls.some(([p]) => p.label === t.retry)).toBe(true);
    await press(t.retry);
    expect(add).toHaveBeenLastCalledWith('ABCD1234', undefined);
    expect(labels()).toContain(w.chooseSalon);
  },
);
