import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Text, useWindowDimensions, type TextStyle } from 'react-native';
import type { ClientLoyaltyCard } from '../src/api';
import { referralWords } from '../src/referralWords';
import { ReferralCard } from '../src/screens/ReferralCard';
import { Button } from '../src/ui';

jest.mock('react-native', () => ({
  Platform: { OS: 'web' },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  View: jest.fn(({ children }: { children: ReactNode }) => children),
  Text: jest.fn(() => null),
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('../src/ui', () => ({
  Card: ({ children }: { children: ReactNode }) => children,
  Button: jest.fn(() => null),
  colors: {},
}));
// The QR code is SVG, which this test DOM cannot draw.
jest.mock('../src/QrView', () => ({ QrView: () => null }));
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  jest.clearAllMocks();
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
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});
const w = referralWords.pl;
const card = {
  organization: { id: 'one', name: 'Studio' },
  bookingSlug: 'studio',
  currency: 'PLN',
  referral: { code: ' ANNA7K2M ', friendPercent: 15, rewardGrosze: 2000, friends: [] },
};
const share = jest.fn<() => Promise<void>>();
const writeText = jest.fn<(text: string) => Promise<void>>();
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
beforeEach(() => {
  share.mockReset().mockResolvedValue(undefined);
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { share, clipboard: { writeText } },
  });
});
afterEach(() => {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else Reflect.deleteProperty(globalThis, 'navigator');
});

async function render(data: unknown = card) {
  jest.mocked(Button).mockClear();
  jest.mocked(Text).mockClear();
  await act(async () =>
    root.render(createElement(ReferralCard, { card: data as ClientLoyaltyCard, locale: 'pl' })),
  );
}
function button(label: string) {
  return jest
    .mocked(Button)
    .mock.calls.map(([props]) => props)
    .findLast((props) => props.label === label)!;
}
function status() {
  return jest
    .mocked(Text)
    .mock.calls.map(([props]) => props)
    .findLast((props) => props.role === 'status');
}

it.each<[string, string | undefined]>([
  ['missing', undefined],
  ['oversized with a valid prefix', 'ANNA7K2M'.repeat(1024)],
])('retires old actions and feedback when the code becomes %s', async (_, code) => {
  await render();
  const copy = button(w.copy).onPress;
  const send = button(w.share).onPress;
  await act(async () => copy());
  expect(status()?.children).toBe(w.linkCopied);
  await render({
    ...card,
    referral: { ...card.referral, code, friends: [{ status: 'waiting', firstName: 'Ada' }] },
  });
  const texts = jest.mocked(Text).mock.calls.map(([props]) => props);
  expect(texts.map((text) => text.children)).toContain('Ada');
  expect(texts.some((text) => text.testID === 'referral-code')).toBe(false);
  expect(Button).not.toHaveBeenCalled();
  expect(status()).toBeUndefined();
  // A queued press on the previous invitation must not use the retired code.
  await act(async () => {
    copy();
    send();
  });
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(share).not.toHaveBeenCalled();
});

it('allows the manual copy hint to wrap at 320 px and 200% and clears it on retry', async () => {
  writeText.mockRejectedValueOnce(new Error('Clipboard blocked'));
  await render();
  await act(async () => button(w.copy).onPress());
  expect(writeText).toHaveBeenCalledWith('http://localhost:3000/pl/b/studio?ref=ANNA7K2M');
  const hint = status()!;
  expect(hint.children).toBe(w.failed.replace('{code}', 'ANNA7K2M'));
  expect(hint['aria-live']).toBe('polite');
  const { width, fontScale } = useWindowDimensions();
  const style = hint.style as TextStyle;
  // Even at half an em per character the hint needs more than one line.
  expect((String(hint.children).length * style.fontSize! * fontScale) / 2).toBeGreaterThan(width);
  expect(style).toMatchObject({ overflowWrap: 'anywhere' });
  expect(style.height).toBeUndefined();
  expect(hint.numberOfLines).toBeUndefined();
  expect(hint.allowFontScaling).not.toBe(false);
  expect(hint.maxFontSizeMultiplier || Infinity).toBeGreaterThanOrEqual(fontScale);
  expect(button(w.copy).busy).toBe(false);
  await act(async () => button(w.copy).onPress());
  expect(writeText).toHaveBeenCalledTimes(2);
  expect(status()?.children).toBe(w.linkCopied);
});

it('blocks repeat presses until a failed share fallback settles, then retries sharing', async () => {
  share.mockRejectedValueOnce(new Error('Share unavailable'));
  let rejectCopy!: (error: Error) => void;
  writeText.mockReturnValueOnce(
    new Promise((_, reject) => {
      rejectCopy = reject;
    }),
  );
  await render();
  await act(async () => button(w.share).onPress());
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining('ANNA7K2M'));
  expect(button(w.share).busy).toBe(true);
  expect(button(w.copy).disabled).toBe(true);
  await act(async () => {
    button(w.share).onPress();
    button(w.copy).onPress();
  });
  expect(share).toHaveBeenCalledTimes(1);
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(status()).toBeUndefined();
  await act(async () => rejectCopy(new Error('Clipboard blocked')));
  expect(status()?.children).toBe(w.failed.replace('{code}', 'ANNA7K2M'));
  expect(button(w.share).busy).toBe(false);
  expect(button(w.copy).disabled).toBe(false);
  jest.mocked(Text).mockClear();
  await act(async () => button(w.share).onPress());
  expect(share).toHaveBeenCalledTimes(2);
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(status()).toBeUndefined();
});
