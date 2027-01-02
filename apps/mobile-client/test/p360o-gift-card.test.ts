import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ClientVoucher } from '../src/api';
import type { ShareTools } from '../src/share';
import { GiftCard } from '../src/screens/voucher/GiftCard';
import { ShareVoucher } from '../src/screens/voucher/ShareVoucher';
import { buyWords } from '../src/screens/voucher/buyWords';

const webShare = vi.fn<NonNullable<ShareTools['webShare']>>();
const copy = vi.fn<NonNullable<ShareTools['copy']>>();
vi.mock('../src/screens/shareTools', () => ({ shareTools: () => ({ webShare, copy }) }));

type Control = {
  label?: string;
  onPress?: () => void;
  disabled?: boolean;
  role?: string;
  children?: string;
  style?: object;
  numberOfLines?: number;
  allowFontScaling?: boolean;
};
const mounted = new Set<Control>();
function ControlStub(props: Control) {
  useLayoutEffect(() => {
    mounted.add(props);
    return () => {
      mounted.delete(props);
    };
  }, [props]);
  return null;
}
vi.mock('../src/ui', () => ({ Button: ControlStub, colors: {} }));
vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles },
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 2, fontScale: 2 }),
  View: ({ children }: { children: ReactNode }) => children,
  Text: ControlStub,
}));

const words = buyWords.en;
const to = 'Alexandra'.repeat(6);
const message = 'Happy birthday!\n' + 'Congratulations'.repeat(10);
const voucher: ClientVoucher = {
  id: 'gift',
  orderId: 'order',
  salonName: 'Studio',
  code: 'ABCD2345',
  amountGrosze: 12505,
  balanceGrosze: 12505,
  currency: 'PLN',
  soldDate: '2020-01-01',
  validUntil: null,
  status: 'active',
  canGive: true,
  gift: { to, from: 'Sam', message },
  uses: [],
};

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 11,
      ownerDocument: new EventTarget(),
    }) as unknown as DocumentFragment,
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  webShare.mockReset();
  copy.mockReset();
});

const button = (label: string) => [...mounted].find((control) => control.label === label);
const feedback = () =>
  [...mounted].find((control) => control.role === 'alert' || control.role === 'status');
const press = async (label: string) => {
  const action = button(label);
  expect(action?.disabled).toBe(false);
  await act(async () => action!.onPress!());
};
const show = (data: ClientVoucher) =>
  act(async () => root.render(createElement(ShareVoucher, { voucher: data, locale: 'en' })));

it.each([
  { status: 'used', balanceGrosze: 0, validUntil: null },
  { status: 'expired', balanceGrosze: 12505, validUntil: '2020-02-29' },
] as const)(
  'removes send but still copies just the code when a gift becomes $status',
  async (changes) => {
    await show(voucher);
    expect(button(words.send)).toBeDefined();
    await show({ ...voucher, ...changes, canGive: false });
    expect(button(words.send)).toBeUndefined();
    await press(words.copy);
    expect(copy.mock.calls).toEqual([['ABCD 2345']]);
    expect(webShare).not.toHaveBeenCalled();
    expect(feedback()).toMatchObject({ role: 'status', children: words.copied });
  },
);

it('keeps long recipient and multiline wish wrappable alongside a past expiry at 320px', async () => {
  await act(async () =>
    root.render(
      createElement(GiftCard, {
        ...voucher,
        locale: 'en',
        validUntil: '2020-02-29',
      }),
    ),
  );
  for (const text of ['For ' + to, message, 'Studio · until 29/02/2020']) {
    const line = [...mounted].find((control) => control.children === text);
    expect(line?.style).toMatchObject({ overflowWrap: 'anywhere', whiteSpace: 'pre-line' });
    expect(line?.numberOfLines).toBeUndefined();
    expect(line?.allowFontScaling).not.toBe(false);
  }
});

it('clears the send alert during retry and resends the full gift after both channels fail', async () => {
  webShare.mockRejectedValueOnce(new Error('Share unavailable'));
  copy.mockRejectedValueOnce(new Error('Clipboard denied'));
  await show(voucher);
  await press(words.send);
  expect(feedback()).toMatchObject({ role: 'alert', children: words.shareFailed });
  const payload = webShare.mock.calls[0]![0];
  expect(payload.text).toContain('For ' + to + '\n' + message + '\nfrom Sam');
  expect(payload.text).toContain('ABCD 2345');
  expect(copy.mock.calls).toEqual([[payload.text]]);

  let finish!: () => void;
  webShare.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await press(words.send);
  expect(feedback()).toBeUndefined();
  expect(button(words.send)?.disabled).toBe(true);
  expect(button(words.copy)?.disabled).toBe(true);
  await act(async () => finish());
  expect(webShare.mock.calls).toEqual([[payload], [payload]]);
  expect(copy).toHaveBeenCalledTimes(1);
  expect(feedback()).toBeUndefined();
  expect(button(words.send)?.disabled).toBe(false);
  expect(button(words.copy)?.disabled).toBe(false);
});
