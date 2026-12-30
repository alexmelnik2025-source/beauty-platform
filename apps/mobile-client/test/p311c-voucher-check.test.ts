import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Text, TextInput } from 'react-native';
import { afterEach, expect, it, vi } from 'vitest';
import { ClientApi, type PublicGiftVoucher } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { VoucherCheck } from '../src/screens/VoucherCheck';
import { SalonAction } from '../src/screens/SalonAction';
import { Button, ErrorText } from '../src/ui';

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
  balanceGrosze: 1500,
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

it.each([
  null,
  {},
  { ...voucher, balanceGrosze: undefined },
  { ...voucher, amountGrosze: 100 },
  { ...voucher, currency: undefined },
  { ...voucher, status: 'unknown' },
  { ...voucher, balanceGrosze: 0 },
  { ...voucher, validUntil: undefined },
  { ...voucher, validUntil: '2027-02-29' },
  { ...voucher, validUntil: 'bad' },
])('keeps the code and offers retry for an invalid voucher response %j', async (response) => {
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
    .mockResolvedValueOnce(response as PublicGiftVoucher)
    .mockResolvedValueOnce(voucher);
  try {
    await act(async () =>
      root.render(createElement(VoucherCheck, { api, t, locale: 'pl', slug: 'studio' })),
    );
    await act(async () => vi.mocked(SalonAction).mock.lastCall![0].onPress());
    await act(async () => vi.mocked(TextInput).mock.lastCall![0].onChangeText!('abcd-1234'));
    await act(async () => button().onPress());
    expect(texts()).not.toContain(t.voucherCheck.payAtSalon);
    expect(button().label).toBe(t.retry);
    expect(ErrorText).toHaveBeenCalled();
    expect(vi.mocked(TextInput).mock.lastCall![0].value).toBe('abcd-1234');
    await act(async () => button().onPress());
    expect(read.mock.calls).toEqual([
      ['studio', 'ABCD-1234'],
      ['studio', 'ABCD-1234'],
    ]);
    expect(texts()).toContain(t.voucherCheck.payAtSalon);
    expect(texts()).toContainEqual(expect.stringContaining('29 lutego 2028'));
  } finally {
    await act(async () => root.unmount());
  }
});
