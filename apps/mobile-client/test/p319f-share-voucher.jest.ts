import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClientVoucher, Locale } from '../src/api';
import type { ShareTools } from '../src/share';
import { ShareVoucher } from '../src/screens/voucher/ShareVoucher';
import { buyWords } from '../src/screens/voucher/buyWords';

let tools: ShareTools;
const copy = jest.fn<(text: string) => Promise<void>>();
jest.mock('../src/screens/shareTools', () => ({ shareTools: () => tools }));

type Action = { label: string; disabled: boolean; onPress: () => void };
type Feedback = { children: string; role: string };
const actions = new Map<string, Action>();
let feedback: Feedback | undefined;
function MockButton(props: Action) {
  useLayoutEffect(() => {
    actions.set(props.label, props);
    return () => {
      actions.delete(props.label);
    };
  }, [props]);
  return null;
}
function MockText(props: Feedback) {
  useLayoutEffect(() => {
    feedback = props;
    return () => {
      feedback = undefined;
    };
  }, [props]);
  return null;
}
jest.mock('../src/ui', () => ({ colors: {}, Button: MockButton }));
jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  View: ({ children }: { children: ReactNode }) => children,
  Text: MockText,
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  tools = { copy: copy.mockReset().mockResolvedValue(undefined) };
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
});

const voucher: ClientVoucher = {
  id: 'v',
  salonName: 'Studio',
  code: 'ABCD2345',
  amountGrosze: 12345,
  balanceGrosze: 12345,
  currency: 'PLN',
  validUntil: null,
  status: 'active',
  soldDate: '2026-12-27',
  orderId: 'o',
  gift: null,
  canGive: true,
  uses: [],
};
const show = (locale: Locale, changes: Partial<ClientVoucher> = {}) =>
  act(async () =>
    root.render(createElement(ShareVoucher, { locale, voucher: { ...voucher, ...changes } })),
  );
const press = (label: string) =>
  act(async () => {
    const button = actions.get(label)!;
    expect(button.disabled).toBe(false);
    button.onPress();
  });

it.each(['', '   ', 'AB', undefined])('offers no actions for an unusable code %p', async (code) => {
  await show('en', { code });
  expect(actions.size).toBe(0);
});

it('clears previous feedback on dismissal and never copies on native or browser cancellation', async () => {
  const w = buyWords.ru;
  await show('ru');
  tools.native = async () => ({ action: 'dismissedAction' });
  await press(w.copy);
  expect(feedback?.role).toBe('status');
  await press(w.send);
  expect(feedback).toBeUndefined();
  tools = {
    copy,
    webShare: async () => {
      throw { name: 'AbortError' };
    },
  };
  await press(w.send);
  expect(feedback).toBeUndefined();
  expect(copy.mock.calls).toEqual([['ABCD 2345']]);
});

it.each([
  ['pl', 'Karta podarunkowa', 'ważny do'],
  ['en', 'Gift voucher', 'valid until'],
  ['uk', 'Подарунковий сертифікат', 'діє до'],
  ['ru', 'Подарочный сертификат', 'действует до'],
] satisfies [Locale, string, string][])(
  'sends the localized card and reports clipboard errors in %s',
  async (locale, title, until) => {
    const w = buyWords[locale];
    const share = jest.fn<NonNullable<ShareTools['webShare']>>().mockResolvedValue(undefined);
    tools.webShare = share;
    await show(locale);
    for (const word of [w.send, w.copy, w.copied, w.copyFailed, w.shareFailed])
      expect(word).toMatch(/\S/);
    await press(w.send);
    const [{ text }] = share.mock.calls[0]!;
    expect(share).toHaveBeenCalledWith({ title, text });
    expect(text).toContain(title);
    expect(text).toMatch(/123[,.]45/);
    expect(text).toContain('ABCD 2345, ' + until + ' —');
    expect(text).not.toMatch(/undefined|null|[{}]/);
    expect(copy).not.toHaveBeenCalled();
    expect(feedback).toBeUndefined();

    tools = { copy };
    copy.mockRejectedValueOnce(new Error('Denied'));
    await press(w.copy);
    expect(feedback).toMatchObject({ role: 'alert', children: w.copyFailed });
    await press(w.send);
    expect(copy).toHaveBeenLastCalledWith(text);
    expect(feedback).toMatchObject({ role: 'status', children: w.copied });
    tools = {};
    await press(w.send);
    expect(feedback).toMatchObject({ role: 'alert', children: w.shareFailed });
    await press(w.copy);
    expect(feedback).toMatchObject({ role: 'alert', children: w.copyFailed });
  },
);

it('does not show a previous copy confirmation for a different code', async () => {
  const w = buyWords.pl;
  await show('pl');
  await press(w.copy);
  expect(feedback?.children).toBe(w.copied);
  await show('pl', { code: 'XYZW6789', canGive: false });
  expect(feedback).toBeUndefined();
  expect(actions.has(w.send)).toBe(false);
  await press(w.copy);
  expect(copy).toHaveBeenLastCalledWith('XYZW 6789');
});
