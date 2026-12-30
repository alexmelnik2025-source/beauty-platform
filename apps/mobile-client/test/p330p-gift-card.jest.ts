import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClientVoucher } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { ShareVoucher } from '../src/screens/voucher/ShareVoucher';
import { GiftCard } from '../src/screens/voucher/GiftCard';
import { buyWords } from '../src/screens/voucher/buyWords';

const copy = jest.fn<(text: string) => Promise<void>>();
jest.mock('../src/screens/shareTools', () => ({ shareTools: () => ({ copy }) }));
const buttons = new Map<string, () => void>();
const lines: string[] = [];
const labels = new Map<string, string>();
let feedback: string | undefined;
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({
    children,
    role,
    accessibilityLabel,
  }: {
    children: string;
    role?: string;
    accessibilityLabel?: string;
  }) => {
    if (role === 'alert' || role === 'status') feedback = children;
    lines.push(children);
    if (accessibilityLabel) labels.set(children, accessibilityLabel);
    return null;
  },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    buttons.set(label, onPress);
    return null;
  },
}));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  buttons.clear();
  labels.clear();
  lines.length = 0;
  feedback = undefined;
  copy.mockReset();
});
const voucher: ClientVoucher = {
  id: 'v',
  salonName: 'Studio',
  code: 'ABCD2345',
  amountGrosze: 10000,
  balanceGrosze: 10000,
  currency: 'PLN',
  validUntil: '2027-12-27',
  status: 'active',
  soldDate: '2026-12-27',
  orderId: 'o1',
  gift: { to: 'Anna', message: null, from: null },
  canGive: true,
  uses: [],
};
const w = buyWords.en;
const show = (changes: Partial<ClientVoucher> = {}) =>
  act(async () =>
    root.render(createElement(ShareVoucher, { locale: 'en', voucher: { ...voucher, ...changes } })),
  );
const card = (changes: Partial<ClientVoucher>) =>
  act(async () => root.render(createElement(GiftCard, { ...voucher, ...changes, locale: 'en' })));

it('reads the same characters that are displayed and copied for a printed code', async () => {
  const data = { code: ' abcd-23 45 ' };
  await card(data);
  expect(labels.get('ABCD 2345')).toBe(DICTIONARIES.en.voucherCheck.code + ' A B C D 2 3 4 5');
  await show(data);
  await act(async () => buttons.get(w.copy)!());
  expect(copy).toHaveBeenCalledWith('ABCD 2345');
});

it('keeps the card readable when the code and optional fields are not strings', async () => {
  const data = {
    code: 1234,
    gift: { to: {}, from: false, message: 'Happy birthday' },
  } as unknown as ClientVoucher;
  await card(data);
  expect(lines).toEqual(expect.arrayContaining([w.gift, 'Happy birthday', 'Studio']));
  expect(labels.size).toBe(0);
  await show(data);
  expect(buttons.size).toBe(0);
});

it.each(['2027-02-29', 'bad-date'])(
  'does not send a fabricated expiry for %s',
  async (validUntil) => {
    await show({ validUntil });
    await act(async () => buttons.get(w.send)!());
    expect(copy).toHaveBeenCalledWith(expect.stringContaining('ABCD 2345, valid until —'));
  },
);

it('keeps the wish and sender without leaking missing fields into the message', async () => {
  await show({
    salonName: undefined,
    gift: { from: 'Jan', message: 'Hello' } as ClientVoucher['gift'],
  });
  await act(async () => buttons.get(w.send)!());
  const message = copy.mock.calls[0]![0];
  expect(message).toContain('Hello\nfrom Jan');
  expect(message).not.toMatch(/undefined|null|\{name\}/);
});

it('ignores a second tap and late feedback after switching vouchers with the same code', async () => {
  let finish!: () => void;
  copy.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await show();
  await act(async () => {
    buttons.get(w.send)!();
    buttons.get(w.send)!();
    buttons.get(w.copy)!();
  });
  expect(copy).toHaveBeenCalledTimes(1);
  await show({ id: 'other', salonName: 'Another studio' });
  await act(async () => finish());
  expect(feedback).toBeUndefined();
});
