import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { Text } from 'react-native';
import type { ClientVoucher } from '../src/api';
import { Button } from '../src/ui';
import { ShareVoucher } from '../src/screens/voucher/ShareVoucher';
import { buyWords } from '../src/screens/voucher/buyWords';

const copy = vi.fn<(text: string) => Promise<void>>();
vi.mock('../src/screens/shareTools', () => ({ shareTools: () => ({ copy }) }));
vi.mock('../src/ui', () => ({ Button: vi.fn(() => null), colors: {} }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: vi.fn(() => null),
}));

afterEach(() => vi.unstubAllGlobals());

it('retries a failed copy once and isolates a late result after leaving the card', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', { HTMLIFrameElement: class {} });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 11,
      ownerDocument: new EventTarget(),
    }) as unknown as DocumentFragment,
  );
  const voucher = {
    id: 'a',
    code: 'abcd-1234',
    canGive: true,
    amountGrosze: 1,
    currency: 'PLN',
    salonName: 'Studio',
  } as ClientVoucher;
  const show = () =>
    act(async () => root.render(createElement(ShareVoucher, { locale: 'en', voucher })));
  const buttons = () =>
    vi
      .mocked(Button)
      .mock.calls.slice(-2)
      .map(([props]) => props);
  const feedback = vi.mocked(Text);
  const words = buyWords.en;
  try {
    await show();
    copy.mockRejectedValueOnce(new Error('Denied'));
    await act(async () => buttons()[1]!.onPress());
    expect(feedback.mock.lastCall?.[0]).toMatchObject({
      role: 'alert',
      children: words.copyFailed,
    });
    let finish!: () => void;
    copy.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const [send, retry] = buttons();
    expect(retry).toMatchObject({ label: words.copy, disabled: false });
    await act(async () => {
      retry!.onPress();
      retry!.onPress();
      send!.onPress();
    });
    expect(copy.mock.calls).toEqual([['ABCD 1234'], ['ABCD 1234']]);
    expect(buttons().map((b) => b.disabled)).toEqual([true, true]);
    await act(async () => root.render(null));
    feedback.mockClear();
    await show();
    await act(async () => finish());
    expect(feedback).not.toHaveBeenCalled();
    copy.mockResolvedValueOnce(undefined);
    await act(async () => buttons()[0]!.onPress());
    expect(copy).toHaveBeenLastCalledWith(
      expect.stringMatching(/0,01\s*zł.*Studio[\s\S]*ABCD 1234/),
    );
    expect(feedback.mock.lastCall?.[0]).toMatchObject({ role: 'status', children: words.copied });
  } finally {
    await act(async () => root.unmount());
  }
});
