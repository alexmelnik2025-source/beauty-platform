import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Text, TextInput } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type PublicGiftVoucher } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { spacedCode, typedAmount, voucherDay } from '../src/voucherBuy';
import { VoucherCheck } from '../src/screens/VoucherCheck';
import { SalonAction } from '../src/screens/SalonAction';
import { Button } from '../src/ui';

vi.mock('expo-secure-store', () => ({}));
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: vi.fn(() => null),
  TextInput: vi.fn(() => null),
  View: ({ children }: { children: ReactNode }) => children,
  Modal: ({ children }: { children: ReactNode }) => children,
  KeyboardAvoidingView: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('../src/KeyboardSafe', () => ({
  KeyboardSafe: ({ children }: { children: ReactNode }) => children,
  useKeyboardFooter: () => ({}),
}));
vi.mock('../src/screens/SalonAction', () => ({ SalonAction: vi.fn(() => null) }));
vi.mock('../src/ui', () => ({
  Pressable: () => null,
  Button: vi.fn(() => null),
  ErrorText: vi.fn(() => null),
  colors: {},
}));

const t = DICTIONARIES.pl;
const voucher: PublicGiftVoucher = {
  code: 'ABCD1234',
  status: 'active',
  amountGrosze: 5000,
  balanceGrosze: 1251,
  currency: 'PLN',
  validUntil: '2028-02-29',
};
const button = () => vi.mocked(Button).mock.lastCall![0];
const texts = () => vi.mocked(Text).mock.calls.map(([props]) => props.children);

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('checks whole purchase amounts against limits set in grosze without rounding', () => {
  const offer = {
    presetsGrosze: [],
    minGrosze: 4901,
    maxGrosze: 5099,
    validMonths: 12,
  };
  expect(typedAmount('49', offer)).toBeNull();
  expect(typedAmount('50', offer)).toBe(5000);
  expect(typedAmount('51', offer)).toBeNull();
});

it('prints the last valid day without rolling an impossible leap day into March', () => {
  expect(voucherDay('2028-02-29', 'pl')).toBe('29.02.2028');
  expect(voucherDay('2027-02-29', 'pl')).toBe('—');
});

it('refreshes a partially spent gift when the same code is entered after expiry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as HTMLElement,
  );
  const api = new ClientApi('', { get: vi.fn(), set: vi.fn() });
  const read = vi
    .spyOn(ClientApi.prototype, 'voucherBalance')
    .mockResolvedValueOnce(voucher)
    .mockResolvedValueOnce({ ...voucher, status: 'expired' });
  try {
    await act(async () =>
      root.render(createElement(VoucherCheck, { api, t, locale: 'pl', slug: 'studio' })),
    );
    await act(async () => vi.mocked(SalonAction).mock.lastCall![0].onPress());
    const input = () => vi.mocked(TextInput).mock.lastCall![0];
    const lookup = async (code: string) => {
      await act(async () => input().onChangeText!(code));
      vi.mocked(Text).mockClear();
      await act(async () => button().onPress());
    };
    const v = t.voucherCheck;
    await lookup(spacedCode(voucher.code));
    expect(texts()).toContainEqual(expect.stringMatching(/^12,51\s*zł$/));
    expect(texts()).toContainEqual(expect.stringMatching(/50\s*zł/));
    expect(texts()).toContain(v.statusActive);
    expect(texts()).toContain(v.payAtSalon);
    expect(button().label).toBe(v.another);
    await act(async () => button().onPress());
    expect(input().value).toBe('');

    await lookup('abcd1234');
    expect(read.mock.calls).toEqual([
      ['studio', 'ABCD1234'],
      ['studio', 'ABCD1234'],
    ]);
    expect(texts()).toContain(v.statusExpired);
    expect(texts()).toContainEqual(expect.stringContaining('29 lutego 2028'));
    expect(texts()).not.toContain(v.statusActive);
    expect(texts()).not.toContain(v.payAtSalon);
  } finally {
    await act(async () => root.unmount());
  }
});
