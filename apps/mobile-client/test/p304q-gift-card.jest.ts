import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClientVoucher } from '../src/api';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { ShareVoucher } from '../src/screens/voucher/ShareVoucher';
import { GiftCard } from '../src/screens/voucher/GiftCard';
import { buyWords } from '../src/screens/voucher/buyWords';

const copy = jest.fn<(text: string) => Promise<void>>();
jest.mock('../src/screens/shareTools', () => ({ shareTools: () => ({ copy }) }));
const buttons = new Map<string, () => void>();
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
const show = () =>
  act(async () => root.render(createElement(ShareVoucher, { locale: 'en', voucher })));
const w = buyWords.en;
it('reports a denied clipboard and allows retry', async () => {
  copy.mockRejectedValueOnce(new Error('Denied')).mockResolvedValueOnce(undefined);
  await show();
  await act(async () => {
    buttons.get(w.copy)!();
  });
  expect(feedback).toBe('Could not copy the code. Try again.');
  await act(async () => {
    buttons.get(w.copy)!();
  });
  expect(feedback).toBe(w.copied);
});
it('prevents overlapping clipboard writes from copy and send', async () => {
  await show();
  await act(async () => {
    const press = buttons.get(w.copy)!;
    press();
    press();
    buttons.get(w.send)!();
  });
  expect(copy.mock.calls).toEqual([['ABCD 2345']]);
});
it('labels the selectable code character by character in each language', async () => {
  for (const locale of LOCALES) {
    await act(async () => root.render(createElement(GiftCard, { ...voucher, locale })));
    expect(labels.get('ABCD 2345')).toBe(
      DICTIONARIES[locale].voucherCheck.code + ' A B C D 2 3 4 5',
    );
  }
});
it('keeps copy feedback in the current language', async () => {
  await show();
  await act(async () => {
    buttons.get(w.copy)!();
  });
  expect(feedback).toBe(w.copied);
  await act(async () => root.render(createElement(ShareVoucher, { locale: 'pl', voucher })));
  expect(feedback).toBe(buyWords.pl.copied);
});
